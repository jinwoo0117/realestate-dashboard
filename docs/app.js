"use strict";

// ------------------------------------------------------------------ 공통 도구

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const won = (man) => {
  if (man == null) return "-";
  man = Math.round(man);
  const eok = Math.floor(man / 10000), rest = man % 10000;
  if (!eok) return rest.toLocaleString() + "만";
  return eok + "억" + (rest ? " " + rest.toLocaleString() : "");
};
const eokShort = (man) => man >= 10000 ? (man / 10000).toFixed(man >= 100000 ? 0 : 1).replace(/\.0$/, "") + "억" : Math.round(man).toLocaleString() + "만";
const pyeong = (m2) => Math.round(m2 / 3.3058);
const ymLabel = (ym) => `${ym.slice(2, 4)}.${ym.slice(4)}`;
const pctHtml = (p) => p == null ? "" : `<span class="${p >= 0 ? "up" : "down"}">${p >= 0 ? "+" : ""}${p.toFixed(1)}%</span>`;
const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];
const cache = {};

async function load(name) {
  if (!cache[name]) {
    cache[name] = fetch(`data/${name}`, { cache: "no-store" }).then(r => {
      if (!r.ok) throw new Error(`${name}: ${r.status}`);
      return r.json();
    });
  }
  return cache[name];
}
const rowsToObjs = (cols, rows) => rows.map(r => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
const regionName = (code) => LATEST.regionNames[code] || code;
const sidoOf = (code) => ({ "11": "서울", "28": "인천", "41": "경기" }[String(code).slice(0, 2)] || code);
const BUCKETS = [["", "면적 전체"], ["0-60", "60㎡ 이하"], ["60-85", "60~85㎡ (국민평형)"], ["85-135", "85~135㎡"], ["135-9999", "135㎡ 초과"]];
const inBucket = (area, b) => { if (!b) return true; const [lo, hi] = b.split("-").map(Number); return (lo === 0 ? area <= hi : area > lo && area <= hi); };

let LATEST = null, TRADES = [];

// ------------------------------------------------------------------ 관심 목록 (브라우저에 저장)

const Watch = {
  get() {
    try { return JSON.parse(localStorage.getItem("watch-v1")) || { regions: [], complexes: [] }; }
    catch { return { regions: [], complexes: [] }; }
  },
  save(w) { localStorage.setItem("watch-v1", JSON.stringify(w)); },
  hasRegion(code) { return this.get().regions.includes(code); },
  hasComplex(cid) { return this.get().complexes.some(c => c.cid === cid); },
  toggleRegion(code) {
    const w = this.get();
    w.regions = w.regions.includes(code) ? w.regions.filter(x => x !== code) : [...w.regions, code];
    this.save(w);
  },
  toggleComplex(c) {
    const w = this.get();
    w.complexes = w.complexes.some(x => x.cid === c.cid) ? w.complexes.filter(x => x.cid !== c.cid) : [...w.complexes, c];
    this.save(w);
  },
};
const starR = (code) => `<button class="star${Watch.hasRegion(code) ? " on" : ""}" title="관심 지역" data-star-r="${esc(code)}">${Watch.hasRegion(code) ? "★" : "☆"}</button>`;
const starC = (c) => `<button class="star${Watch.hasComplex(c.cid) ? " on" : ""}" title="관심 단지" data-star-c='${esc(JSON.stringify(c))}'>${Watch.hasComplex(c.cid) ? "★" : "☆"}</button>`;
const cLink = (sgg, cid, apt) => `<span class="link" data-go="#/c/${esc(sgg)}/${esc(cid)}">${esc(apt)}</span>`;

document.addEventListener("click", (e) => {
  const r = e.target.closest("[data-star-r]");
  if (r) {
    Watch.toggleRegion(r.dataset.starR);
    const on = Watch.hasRegion(r.dataset.starR);
    document.querySelectorAll(`[data-star-r="${CSS.escape(r.dataset.starR)}"]`).forEach(b => { b.classList.toggle("on", on); b.textContent = on ? "★" : "☆"; });
    return;
  }
  const c = e.target.closest("[data-star-c]");
  if (c) {
    const obj = JSON.parse(c.dataset.starC);
    Watch.toggleComplex(obj);
    const on = Watch.hasComplex(obj.cid);
    document.querySelectorAll("[data-star-c]").forEach(b => {
      if (JSON.parse(b.dataset.starC).cid === obj.cid) { b.classList.toggle("on", on); b.textContent = on ? "★" : "☆"; }
    });
    return;
  }
  const g = e.target.closest("[data-go]");
  if (g) location.hash = g.dataset.go;
});

// ------------------------------------------------------------------ 선 그래프 (SVG, 마우스 올리면 값 표시)

const tip = $("#tip");
function showTip(html, x, y) {
  tip.innerHTML = html; tip.style.display = "block";
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let left = x + 14, top = y - h - 10;
  if (left + w > window.scrollX + document.documentElement.clientWidth - 8) left = x - w - 14;
  if (top < window.scrollY + 4) top = y + 14;
  tip.style.left = left + "px"; tip.style.top = top + "px";
}
const hideTip = () => { tip.style.display = "none"; };

function niceTicks(min, max, count = 5) {
  if (min === max) { min -= 1; max += 1; }
  const step0 = (max - min) / count, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(6));
  return out;
}

/** opts: { xs:[ym], series:[{name,color,values:[n|null]}], band:{lo,hi}|null, yFmt, tipRows(i)->html, height, zeroBase } */
function lineChart(el, opts) {
  const W = Math.max(320, el.clientWidth), H = opts.height || 260;
  const m = { l: 52, r: opts.series.length > 1 ? 88 : 16, t: 10, b: 26 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b, n = opts.xs.length;
  const vals = opts.series.flatMap(s => s.values).concat(opts.band ? [...opts.band.lo, ...opts.band.hi] : []).filter(v => v != null);
  if (!vals.length) { el.innerHTML = `<div class="empty">표시할 거래가 없어요</div>`; return; }
  const ticks = niceTicks(opts.zeroBase ? 0 : Math.min(...vals), Math.max(...vals));
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const X = (i) => m.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
  const Y = (v) => m.t + ih - ((v - y0) / (y1 - y0)) * ih;
  const path = (values) => {
    let d = "", pen = false;
    values.forEach((v, i) => { if (v == null) { if (!opts.connectGaps) pen = false; return; } d += (pen ? "L" : "M") + X(i).toFixed(1) + "," + Y(v).toFixed(1); pen = true; });
    return d;
  };
  let svg = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(opts.label || "")}">`;
  svg += `<g class="axis">`;
  for (const t of ticks) svg += `<line class="gridline" x1="${m.l}" x2="${m.l + iw}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end">${opts.yFmt(t)}</text>`;
  const every = Math.max(1, Math.ceil(n / (iw / 56)));
  opts.xs.forEach((ym, i) => {
    const jan = ym.endsWith("01");
    if ((n > 24 ? jan : i % every === 0) || i === n - 1) svg += `<text x="${X(i)}" y="${H - 6}" text-anchor="middle">${n > 24 && jan ? ym.slice(0, 4) : ymLabel(ym)}</text>`;
  });
  svg += `<line class="baseline" x1="${m.l}" x2="${m.l + iw}" y1="${m.t + ih}" y2="${m.t + ih}"/></g>`;
  if (opts.band) {
    let top = "", bot = "";
    opts.band.hi.forEach((v, i) => { if (v != null) top += (top ? "L" : "M") + X(i) + "," + Y(v); });
    for (let i = n - 1; i >= 0; i--) { const v = opts.band.lo[i]; if (v != null) bot += "L" + X(i) + "," + Y(v); }
    if (top) svg += `<path d="${top}${bot}Z" fill="var(--band)" stroke="none"/>`;
  }
  opts.series.forEach((s) => {
    svg += `<path class="series" d="${path(s.values)}" stroke="${s.color}"/>`;
    const pts = s.values.filter(v => v != null).length;
    if (pts <= 3 || opts.dots) s.values.forEach((v, i) => { if (v != null) svg += `<circle class="dot" cx="${X(i)}" cy="${Y(v)}" r="4" fill="${s.color}"/>`; });
  });
  if (opts.series.length > 1) { // 선 끝에 이름 직접 표시
    const ends = opts.series.map(s => { let i = s.values.length - 1; while (i >= 0 && s.values[i] == null) i--; return { s, i, y: i >= 0 ? Y(s.values[i]) : null }; }).filter(e => e.y != null).sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
    for (const e of ends) svg += `<text class="endlabel" x="${X(e.i) + 8}" y="${e.y + 4}">${esc(e.s.name)}</text>`;
  }
  svg += `<g class="hover" style="display:none"><line class="cross" y1="${m.t}" y2="${m.t + ih}"/>${opts.series.map(s => `<circle class="dot" r="5" fill="${s.color}"/>`).join("")}</g>`;
  svg += `<rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" class="hit"/></svg>`;
  el.innerHTML = svg; el.classList.add("chart");
  const sv = $("svg", el), hov = $(".hover", el), hit = $(".hit", el);
  const move = (ev) => {
    const r = sv.getBoundingClientRect(), px = (ev.clientX - r.left) * (W / r.width);
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - m.l) / iw) * (n - 1))));
    hov.style.display = "";
    $(".cross", hov).setAttribute("x1", X(i)); $(".cross", hov).setAttribute("x2", X(i));
    hov.querySelectorAll("circle").forEach((c, k) => {
      const v = opts.series[k].values[i];
      c.style.display = v == null ? "none" : ""; if (v != null) { c.setAttribute("cx", X(i)); c.setAttribute("cy", Y(v)); }
    });
    showTip(`<b>${opts.xs[i].slice(0, 4)}년 ${+opts.xs[i].slice(4)}월</b>` + opts.tipRows(i), ev.pageX, ev.pageY);
  };
  hit.addEventListener("mousemove", move);
  hit.addEventListener("mouseleave", () => { hov.style.display = "none"; hideTip(); });
}

// ------------------------------------------------------------------ 화면: 홈

const homeState = { view: "new", sido: "", region: "", area: "", q: "", shown: 100, barSido: "" };

async function renderHome(app) {
  const s = LATEST.summary, tracking = LATEST.tracking;
  if (!tracking && homeState.view === "new") homeState.view = "all";
  app.innerHTML = `
    <section id="watchSummary"></section>
    <section class="cards">
      ${card("오늘 새로 올라온 거래", tracking ? s.newToday.toLocaleString() : "-", tracking ? "어제 이후 새로 신고된 건" : "첫 수집이라 내일부터 집계돼요")}
      ${card("오늘 신고가", s.newHighToday.toLocaleString(), "같은 단지·면적 최고가 경신")}
      ${card("최근 7일 거래", s.last7days.toLocaleString(), "계약일 기준, 늦게 더 늘어나요")}
      ${card("최근 7일 해제", s.cancelled.toLocaleString(), "계약 취소로 신고된 건")}
    </section>
    <section class="panel">
      <h2>지역별 거래량 (최근 30일, 계약일 기준)</h2>
      <div class="row"><div class="seg" id="barTabs">${["", "서울", "경기", "인천"].map(v => `<button class="tab${v === homeState.barSido ? " on" : ""}" data-v="${v}">${v || "시도별"}</button>`).join("")}</div></div>
      <div class="bars" id="bars"></div>
    </section>
    <section class="panel">
      <h2>실거래 목록</h2>
      <div class="row"><div class="seg" id="viewTabs">
        ${[["new", "오늘 새로 올라온 거래"], ["high", "신고가"], ["all", "전체"], ["cancel", "해제"]].map(([v, l]) => `<button class="tab${v === homeState.view ? " on" : ""}" data-v="${v}">${l}</button>`).join("")}
      </div></div>
      <div class="row">
        <select id="fSido"><option value="">수도권 전체</option>${["서울", "경기", "인천"].map(s => `<option${s === homeState.sido ? " selected" : ""}>${s}</option>`).join("")}</select>
        <select id="fRegion"></select>
        <select id="fArea">${BUCKETS.map(([v, l]) => `<option value="${v}"${v === homeState.area ? " selected" : ""}>${l}</option>`).join("")}</select>
        <input type="search" id="fApt" placeholder="아파트 이름 검색" value="${esc(homeState.q)}">
      </div>
      <div class="tbl-wrap"><table id="tbl"></table></div>
      <button class="btn" id="more" hidden style="margin-top:12px">더 보기</button>
    </section>`;
  renderBars(); fillRegionSelect(); renderTable();
  $("#barTabs").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; homeState.barSido = b.dataset.v; $("#barTabs").querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x === b)); renderBars(); };
  $("#viewTabs").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; homeState.view = b.dataset.v; homeState.shown = 100; $("#viewTabs").querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x === b)); renderTable(); };
  $("#fSido").onchange = (e) => { homeState.sido = e.target.value; homeState.region = ""; fillRegionSelect(); homeState.shown = 100; renderTable(); };
  $("#fRegion").onchange = (e) => { homeState.region = e.target.value; homeState.shown = 100; renderTable(); };
  $("#fArea").onchange = (e) => { homeState.area = e.target.value; homeState.shown = 100; renderTable(); };
  $("#fApt").oninput = (e) => { homeState.q = e.target.value.trim(); homeState.shown = 100; renderTable(); };
  $("#more").onclick = () => { homeState.shown += 100; renderTable(); };
  renderWatchSummary($("#watchSummary"));
}

function card(label, value, hint) {
  return `<div class="card"><div class="label">${label}</div><div class="value">${value}</div>${hint ? `<div class="hint">${hint}</div>` : ""}</div>`;
}

function renderBars() {
  const from = new Date(LATEST.today); from.setDate(from.getDate() - 30);
  const fromS = from.toISOString().slice(0, 10), counts = {};
  for (const t of TRADES) {
    if (t.cancel || t.date < fromS) continue;
    if (homeState.barSido && sidoOf(t.sgg) !== homeState.barSido) continue;
    const k = homeState.barSido ? regionName(t.sgg) : sidoOf(t.sgg);
    counts[k] = (counts[k] || 0) + 1;
  }
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...rows.map(r => r[1]));
  $("#bars").innerHTML = rows.length ? rows.map(([k, v]) => `<div class="bar-row"><span>${esc(k)}</span><div class="bar" style="width:${v / max * 100}%"></div><span class="num">${v.toLocaleString()}건</span></div>`).join("") : `<div class="empty">거래가 없어요</div>`;
}

function fillRegionSelect() {
  const codes = [...new Set(TRADES.filter(t => !homeState.sido || sidoOf(t.sgg) === homeState.sido).map(t => t.sgg))].sort((a, b) => regionName(a).localeCompare(regionName(b), "ko"));
  $("#fRegion").innerHTML = `<option value="">시군구 전체</option>` + codes.map(c => `<option value="${c}"${c === homeState.region ? " selected" : ""}>${esc(regionName(c))}</option>`).join("");
}

function renderTable() {
  const st = homeState;
  const rows = TRADES.filter(t => {
    if (st.view === "new" && t.firstSeen !== LATEST.today) return false;
    if (st.view === "high" && !t.newHigh) return false;
    if (st.view === "cancel" ? !t.cancel : (t.cancel && st.view !== "all")) return false;
    if (st.sido && sidoOf(t.sgg) !== st.sido) return false;
    if (st.region && t.sgg !== st.region) return false;
    if (!inBucket(t.area, st.area)) return false;
    if (st.q && !t.apt.includes(st.q)) return false;
    return true;
  });
  const tbl = $("#tbl");
  if (!rows.length) { tbl.innerHTML = `<tr><td class="empty">조건에 맞는 거래가 없어요</td></tr>`; $("#more").hidden = true; return; }
  tbl.innerHTML = `<tr><th></th><th>계약일</th><th>지역</th><th>아파트</th><th class="num">전용(평)</th><th class="num">층</th><th class="num">거래가</th><th class="num">직전 최고 대비</th><th>구분</th></tr>` +
    rows.slice(0, st.shown).map(t => {
      const diff = t.prevMax ? pctHtml((t.price / t.prevMax - 1) * 100) : "";
      const badges = (t.newHigh ? `<span class="badge b-high">신고가</span>` : "") + (t.firstSeen === LATEST.today ? `<span class="badge b-new">NEW</span>` : "") + (t.cancel ? `<span class="badge b-cancel">해제</span>` : "");
      return `<tr><td>${starC({ cid: t.cid, sgg: t.sgg, apt: t.apt, dong: t.dong })}</td><td>${t.date.slice(5)}</td><td>${esc(regionName(t.sgg))} ${esc(t.dong)}</td><td>${cLink(t.sgg, t.cid, t.apt)}${badges}</td>` +
        `<td class="num">${t.area}㎡ (${pyeong(t.area)})</td><td class="num">${t.floor ?? ""}</td><td class="num"><b>${won(t.price)}</b></td><td class="num">${diff}</td><td>${esc(t.type)}</td></tr>`;
    }).join("");
  $("#more").hidden = rows.length <= st.shown;
  $("#more").textContent = `더 보기 (${(rows.length - st.shown).toLocaleString()}건 남음)`;
}

async function renderWatchSummary(el) {
  const w = Watch.get();
  if (!w.regions.length && !w.complexes.length) {
    el.innerHTML = `<div class="panel note">☆를 눌러 관심 지역이나 단지를 고르면 여기에 모아서 보여줘요. <span class="link" data-go="#/watch">관심 목록에서 고르기</span></div>`;
    return;
  }
  el.innerHTML = `<div class="panel"><h2>내 관심 목록</h2><div class="grid2"><div id="wsR"></div><div id="wsC"></div></div></div>`;
  const [reg, rank] = await Promise.all([load("regions.json"), load("ranking.json")]);
  $("#wsR").innerHTML = `<h3>관심 지역</h3>` + (w.regions.length ? w.regions.map(code => regionLine(reg, code)).join("") : `<div class="note">아직 없어요</div>`);
  const R = rowsToObjs(rank.columns, rank.rows);
  $("#wsC").innerHTML = `<h3>관심 단지</h3>` + (w.complexes.length ? w.complexes.map(c => complexLine(c, R)).join("") : `<div class="note">아직 없어요</div>`);
}

function lastFull(m) { // 신고 지연을 고려해 2달 전까지를 '확정된 달'로 본다
  const full = m.slice(0, Math.max(1, m.length - 1));
  for (let i = full.length - 1; i >= 0; i--) if (full[i][3] != null) return { cur: full[i], idx: i };
  return null;
}

function regionLine(reg, code) {
  const r = reg.regions[code];
  if (!r) return `<div class="watch-item">${starR(code)}<div class="grow">${esc(regionName(code))}<div class="sub">자료 없음</div></div></div>`;
  const lf = lastFull(r.m);
  let yoy = "";
  if (lf && lf.idx >= 12 && r.m[lf.idx - 12][3]) yoy = `1년 전보다 ${pctHtml((lf.cur[3] / r.m[lf.idx - 12][3] - 1) * 100)}`;
  return `<div class="watch-item">${starR(code)}<div class="grow"><span class="link" data-go="#/regions/${esc(code)}">${esc(r.name)}</span>
    <div class="sub">${lf ? `${ymLabel(lf.cur[0])} 중위 평당가 ${won(lf.cur[3])} · 거래 ${lf.cur[1]}건 ${yoy}` : "거래 없음"}</div></div></div>`;
}

function complexLine(c, R) {
  const rows = R.filter(x => x.cid === c.cid).sort((a, b) => b.recentN - a.recentN);
  const top = rows[0];
  const sub = top ? `${top.area}㎡ 최근 ${won(top.lastPrice)} (${top.lastDate.slice(2)}) · 최고 ${won(top.peak)} 대비 ${pctHtml(top.dropPct)}` : "최근 3개월 거래 없음";
  return `<div class="watch-item">${starC(c)}<div class="grow">${cLink(c.sgg, c.cid, c.apt)} <span class="sub">${esc(regionName(c.sgg))} ${esc(c.dong)}</span><div class="sub">${sub}</div></div></div>`;
}

// ------------------------------------------------------------------ 화면: 관심 목록 고르기

async function renderWatch(app) {
  app.innerHTML = `
    <div class="grid2">
      <section class="panel">
        <h2>관심 지역</h2>
        <div class="row"><select id="addRegion"><option value="">지역 추가…</option></select></div>
        <div id="wRegions"></div>
      </section>
      <section class="panel">
        <h2>관심 단지</h2>
        <input type="search" id="cq" placeholder="단지 이름이나 동 이름으로 검색 (예: 래미안, 대치동)" style="width:100%">
        <div class="results" id="cres" hidden></div>
        <div id="wComplexes" style="margin-top:10px"></div>
      </section>
    </div>
    <p class="note">고른 지역과 단지는 홈 맨 위와 지역 시세 차트에 먼저 나와요. 목록 어디서든 ☆를 눌러도 추가돼요.</p>`;
  const [reg, idx, rank] = await Promise.all([load("regions.json"), load("complexes.json"), load("ranking.json")]);
  const R = rowsToObjs(rank.columns, rank.rows);
  const opts = ["수도권", "서울", "경기", "인천"].map(k => `<option value="${k}">${k} 전체</option>`).join("") +
    ["서울", "경기", "인천"].map(s => `<optgroup label="${s}">` + Object.entries(LATEST.regionNames).filter(([c, n]) => sidoOf(c) === s && reg.regions[c]).sort((a, b) => a[1].localeCompare(b[1], "ko")).map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join("") + `</optgroup>`).join("");
  $("#addRegion").innerHTML += opts;
  const draw = () => {
    const w = Watch.get();
    $("#wRegions").innerHTML = w.regions.length ? w.regions.map(c => regionLine(reg, c)).join("") : `<div class="note">아직 없어요</div>`;
    $("#wComplexes").innerHTML = w.complexes.length ? w.complexes.map(c => complexLine(c, R)).join("") : `<div class="note">아직 없어요</div>`;
  };
  draw();
  $("#addRegion").onchange = (e) => { if (e.target.value && !Watch.hasRegion(e.target.value)) Watch.toggleRegion(e.target.value); e.target.value = ""; draw(); };
  $("#cq").oninput = (e) => {
    const q = e.target.value.trim(), box = $("#cres");
    if (q.length < 2) { box.hidden = true; return; }
    const hits = idx.filter(x => x[2].includes(q) || x[3].includes(q)).slice(0, 50);
    box.hidden = false;
    box.innerHTML = hits.length ? hits.map(x => `<div data-c='${esc(JSON.stringify({ cid: x[0], sgg: x[1], apt: x[2], dong: x[3] }))}'>${Watch.hasComplex(x[0]) ? "★" : "☆"} ${esc(x[2])} <span class="note">${esc(regionName(x[1]))} ${esc(x[3])}${x[4] ? ` · ${x[4]}년` : ""} · 거래 ${x[5]}건</span></div>`).join("") : `<div class="note">찾는 단지가 없어요</div>`;
  };
  $("#cres").onclick = (e) => { const d = e.target.closest("[data-c]"); if (!d) return; Watch.toggleComplex(JSON.parse(d.dataset.c)); $("#cq").dispatchEvent(new Event("input")); draw(); };
  $("#wRegions").addEventListener("click", () => setTimeout(draw, 0));
  $("#wComplexes").addEventListener("click", (e) => { if (e.target.closest("[data-star-c]")) setTimeout(draw, 0); });
}

// ------------------------------------------------------------------ 화면: 최고점 대비 하락률

const rankState = { sido: "", region: "", area: "60-85", minN: 2, q: "", sort: "drop", shown: 100, onlyWatch: false };

async function renderRanking(app) {
  app.innerHTML = `<section class="panel"><h2>최고점 대비 하락률</h2><div class="empty">불러오는 중…</div></section>`;
  const rank = await load("ranking.json");
  const R = rowsToObjs(rank.columns, rank.rows);
  const st = rankState;
  app.innerHTML = `
    <section class="panel">
      <h2>최고점 대비 하락률</h2>
      <p class="note" style="margin-top:-6px">같은 단지·같은 전용면적의 보관 기간(${LATEST.historyMonths}개월) 최고가와 최근 3개월 거래 중위가를 비교해요. 거래가 적은 단지는 한 건에 크게 흔들리니 '최근 거래 수'를 함께 보세요.</p>
      <div class="row">
        <select id="rSido"><option value="">수도권 전체</option>${["서울", "경기", "인천"].map(s => `<option${s === st.sido ? " selected" : ""}>${s}</option>`).join("")}</select>
        <select id="rRegion"></select>
        <select id="rArea">${BUCKETS.map(([v, l]) => `<option value="${v}"${v === st.area ? " selected" : ""}>${l}</option>`).join("")}</select>
        <select id="rMin">${[1, 2, 3, 5].map(v => `<option value="${v}"${v === st.minN ? " selected" : ""}>최근 거래 ${v}건 이상</option>`).join("")}</select>
        <input type="search" id="rQ" placeholder="단지 검색" value="${esc(st.q)}">
        <label class="note"><input type="checkbox" id="rWatch"${st.onlyWatch ? " checked" : ""}> 관심 지역만</label>
      </div>
      <div class="tbl-wrap"><table id="rTbl"></table></div>
      <button class="btn" id="rMore" hidden style="margin-top:10px">더 보기</button>
    </section>`;
  const fillR = () => {
    const codes = [...new Set(R.filter(x => !st.sido || sidoOf(x.sgg) === st.sido).map(x => x.sgg))].sort((a, b) => regionName(a).localeCompare(regionName(b), "ko"));
    $("#rRegion").innerHTML = `<option value="">시군구 전체</option>` + codes.map(c => `<option value="${c}"${c === st.region ? " selected" : ""}>${esc(regionName(c))}</option>`).join("");
  };
  const draw = () => {
    const wr = Watch.get().regions;
    let rows = R.filter(x => (!st.sido || sidoOf(x.sgg) === st.sido) && (!st.region || x.sgg === st.region) && inBucket(x.area, st.area) && x.recentN >= st.minN && (!st.q || x.apt.includes(st.q))
      && (!st.onlyWatch || wr.some(c => c === x.sgg || c === sidoOf(x.sgg) || c === "수도권")));
    const key = { drop: (a, b) => a.dropPct - b.dropPct, rise: (a, b) => b.dropPct - a.dropPct, peak: (a, b) => b.peak - a.peak, n: (a, b) => b.recentN - a.recentN }[st.sort];
    rows.sort(key);
    const th = (k, l) => `<th class="num sort" data-sort="${k}">${l}${st.sort === k ? " ▾" : ""}</th>`;
    $("#rTbl").innerHTML = rows.length ? `<tr><th></th><th>단지</th><th>지역</th><th class="num">전용(평)</th>${th("peak", "최고가 (시점)")}<th class="num">최근 3개월 중위가</th>${th("drop", "최고점 대비")}${th("n", "최근 거래 수")}<th class="num">마지막 거래</th></tr>` +
      rows.slice(0, st.shown).map(x => `<tr><td>${starC({ cid: x.cid, sgg: x.sgg, apt: x.apt, dong: x.dong })}</td><td>${cLink(x.sgg, x.cid, x.apt)}</td><td>${esc(regionName(x.sgg))} ${esc(x.dong)}</td>
        <td class="num">${x.area}㎡ (${pyeong(x.area)})</td><td class="num">${won(x.peak)} <span class="note">${x.peakDate.slice(2, 7)}</span></td><td class="num"><b>${won(x.recentMedian)}</b></td>
        <td class="num">${pctHtml(x.dropPct)}</td><td class="num">${x.recentN}</td><td class="num">${won(x.lastPrice)} <span class="note">${x.lastDate.slice(5)}</span></td></tr>`).join("")
      : `<tr><td class="empty">조건에 맞는 단지가 없어요</td></tr>`;
    $("#rMore").hidden = rows.length <= st.shown;
    $("#rMore").textContent = `더 보기 (${(rows.length - st.shown).toLocaleString()}개 남음)`;
  };
  fillR(); draw();
  const reset = () => { st.shown = 100; draw(); };
  $("#rSido").onchange = (e) => { st.sido = e.target.value; st.region = ""; fillR(); reset(); };
  $("#rRegion").onchange = (e) => { st.region = e.target.value; reset(); };
  $("#rArea").onchange = (e) => { st.area = e.target.value; reset(); };
  $("#rMin").onchange = (e) => { st.minN = +e.target.value; reset(); };
  $("#rQ").oninput = (e) => { st.q = e.target.value.trim(); reset(); };
  $("#rWatch").onchange = (e) => { st.onlyWatch = e.target.checked; reset(); };
  $("#rTbl").onclick = (e) => { const t = e.target.closest("[data-sort]"); if (!t) return; st.sort = st.sort === "drop" && t.dataset.sort === "drop" ? "rise" : t.dataset.sort; reset(); };
  $("#rMore").onclick = () => { st.shown += 100; draw(); };
}

// ------------------------------------------------------------------ 화면: 지역 시세 (지도 + 비교 추이)

const regState = { zoom: "수도권", metric: "vol", area: "전체", sel: null, picked: null, tMetric: "ppy", range: 60 };
const METRICS = { vol: "거래량 변화", yoy: "가격 1년 변화", ppy: "중위 평당가", price: "중위 거래가", n: "거래량" };
const DIVERGING = (m) => m === "yoy" || m === "vol";

function regionValue(reg, code, metric, area) {
  if (metric === "yoy") return reg.regions[code]?.yoy ?? null;
  if (metric === "vol") return reg.regions[code]?.vol ?? null;
  const v = reg.heat[code]?.[area];
  if (!v) return null;
  if (metric === "n") return v[0];
  if (v[0] < 3) return null;
  return metric === "price" ? v[1] : v[2];
}
const fmtMetric = (metric, v) => v == null ? "-" : metric === "n" ? v.toLocaleString() + "건" : DIVERGING(metric) ? (v >= 0 ? "+" : "") + v.toFixed(metric === "vol" ? 0 : 1) + "%" : won(v);
const CUTS = { yoy: [-6, -3, -1, 1, 3, 6], vol: [-30, -15, -5, 5, 15, 30] };
const YOY_STEPS = ["n3", "n2", "n1", "0", "p1", "p2", "p3"];

async function renderRegions(app, focus) {
  app.innerHTML = `<section class="panel"><div class="empty">불러오는 중…</div></section>`;
  const [reg, map] = await Promise.all([load("regions.json"), fetch("map.json").then(r => r.json())]);
  const st = regState;
  const watched = Watch.get().regions.filter(c => reg.regions[c]);
  if (!st.picked) st.picked = watched.length ? watched.slice(0, 3) : ["수도권"];
  if (focus && reg.regions[focus]) { st.sel = focus; if (/^\d+$/.test(focus)) st.zoom = sidoOf(focus); }
  if (!st.sel && watched.find(c => /^\d+$/.test(c))) st.sel = watched.find(c => /^\d+$/.test(c));

  const seg = (id, items, cur) => `<div class="seg" id="${id}">${items.map(([v, l]) => `<button class="${v === cur ? "on" : ""}" data-v="${v}">${l}</button>`).join("")}</div>`;
  app.innerHTML = `
    <section class="panel">
      <div class="row">
        ${seg("mMetric", Object.entries(METRICS), st.metric)}
        <select id="mArea">${reg.buckets.map(b => `<option${b === st.area ? " selected" : ""}>${b === "전체" ? "면적 전체" : b}</option>`).join("")}</select>
        <span class="spacer"></span>
        ${seg("zoom", ["수도권", "서울", "경기", "인천"].map(v => [v, v]), st.zoom)}
      </div>
      <div class="map-layout">
        <div><div class="map-wrap" id="map"></div><div id="scale"></div></div>
        <div class="side" id="side"></div>
      </div>
      <p class="note" style="margin-top:12px" id="mapNote"></p>
    </section>
    <section class="panel">
      <div class="row"><h2 style="margin:0">지역 비교 추이</h2><span class="spacer"></span>
        ${seg("tMetric", [["ppy", "중위 평당가"], ["price", "중위 거래가"], ["n", "거래량"]], st.tMetric)}
        ${seg("range", [[12, "1년"], [36, "3년"], [60, "5년"]], st.range)}
      </div>
      <div class="row"><div class="chips" id="chips"></div><select id="addR"><option value="">지역 추가 (최대 3곳)…</option></select></div>
      <div id="trend"></div>
      <p class="note">가장 최근 달은 신고가 다 들어오지 않아 거래량이 적게 보여요.</p>
    </section>`;

  const opts = ["수도권", "서울", "경기", "인천"].map(k => `<option value="${k}">${k} 전체</option>`).join("") +
    ["서울", "경기", "인천"].map(s => `<optgroup label="${s}">` + Object.keys(reg.regions).filter(c => /^\d+$/.test(c) && sidoOf(c) === s).sort((a, b) => regionName(a).localeCompare(regionName(b), "ko")).map(c => `<option value="${c}">${esc(regionName(c))}</option>`).join("") + `</optgroup>`).join("");
  $("#addR").innerHTML += opts;

  const inZoom = (code) => st.zoom === "수도권" || sidoOf(code) === st.zoom;

  function drawMap() {
    const codes = Object.keys(map.regions);
    const vals = codes.filter(inZoom).map(c => regionValue(reg, c, st.metric, st.area)).filter(v => v != null).sort((a, b) => a - b);
    let colorOf, scaleHtml = "";
    if (DIVERGING(st.metric)) {
      const cuts = CUTS[st.metric];
      colorOf = (v) => `var(--div-${YOY_STEPS[cuts.filter(c => v >= c).length]})`;
      scaleHtml = `<div class="scale">${YOY_STEPS.map(s => `<span class="sw" style="background:var(--div-${s})"></span>`).join("")}</div>
        <div class="scale-labels"><span>${cuts[0]}% 이하</span><span>${st.metric === "vol" ? "거래 감소" : "하락"}</span><span>±${cuts[3]}%</span><span>${st.metric === "vol" ? "거래 증가" : "상승"}</span><span>+${cuts[5]}% 이상</span></div>`;
    } else {
      const cuts = [1, 2, 3, 4, 5, 6].map(k => vals[Math.min(vals.length - 1, Math.floor(k / 7 * vals.length))]);
      colorOf = (v) => `var(--seq-${cuts.filter(c => v >= c).length})`;
      scaleHtml = vals.length ? `<div class="scale">${[0, 1, 2, 3, 4, 5, 6].map(k => `<span class="sw" style="background:var(--seq-${k})"></span>`).join("")}</div>
        <div class="scale-labels"><span>${fmtMetric(st.metric, vals[0])}</span><span>${METRICS[st.metric]}${st.metric === "n" ? "" : " · 진할수록 높음"}</span><span>${fmtMetric(st.metric, vals[vals.length - 1])}</span></div>` : "";
    }
    const box = st.zoom === "수도권" ? [0, 0, map.w, map.h] : map.boxes[st.zoom];
    const pad = st.zoom === "수도권" ? 0 : 14;
    const vb = [box[0] - pad, box[1] - pad, box[2] + pad * 2, box[3] + pad * 2];
    let svg = `<svg viewBox="${vb.join(" ")}" role="img" aria-label="수도권 시군구 ${METRICS[st.metric]} 지도">`;
    for (const c of codes) {
      const v = regionValue(reg, c, st.metric, st.area), on = inZoom(c);
      svg += `<path class="rg${c === st.sel ? " sel" : ""}" data-c="${c}" d="${map.regions[c].d}" fill="${on ? (v != null ? colorOf(v) : "var(--nodata)") : "var(--bg)"}"/>`;
    }
    for (const [s, d] of Object.entries(map.sido)) svg += `<path class="sido" d="${d}"/>`;
    {
      const zoomed = st.zoom !== "수도권", fs = zoomed ? Math.max(6, vb[2] / 70) : vb[2] / 95;
      const showVal = DIVERGING(st.metric);
      for (const c of codes.filter(inZoom)) {
        const [x, y] = map.regions[c].c, v = regionValue(reg, c, st.metric, st.area);
        const sw = `font-size:${fs.toFixed(1)}px;stroke-width:${(fs * 0.22).toFixed(2)}px`;
        if (zoomed) {
          const nm = regionName(c).replace(/^\S+시 /, "");
          svg += `<text class="lbl" x="${x}" y="${showVal ? y - fs * 0.15 : y + fs * 0.35}" style="${sw}">${esc(nm)}</text>`;
          if (showVal && v != null) svg += `<text class="lbl val" x="${x}" y="${y + fs * 1.05}" style="${sw}">${fmtMetric(st.metric, v)}</text>`;
        } else if (showVal && v != null && !c.startsWith("11")) {
          svg += `<text class="lbl val" x="${x}" y="${y + fs * 0.35}" style="${sw}">${fmtMetric(st.metric, v)}</text>`;
        }
      }
    }
    // 선택한 지역 테두리가 위로 오게
    if (st.sel && map.regions[st.sel]) svg += `<path class="rg sel" d="${map.regions[st.sel].d}" fill="none" style="pointer-events:none"/>`;
    $("#map").innerHTML = svg + "</svg>";
    const vm = reg.volMonths || [[], []];
    $("#mapNote").innerHTML = st.metric === "vol"
      ? `거래량 변화는 ${vm[0].map(ymLabel).join("·")} 거래 수를 1년 전 ${vm[1].map(ymLabel).join("·")}와 비교해요. 이번 달은 신고가 다 들어오지 않아 뺐어요. 수도권 전체 화면에서는 서울 숫자가 겹쳐서 빼 두었으니 '서울'을 눌러 보세요.`
      : st.metric === "yoy" ? "가격 1년 변화는 최근 3개월 중위 평당가를 1년 전 같은 3개월과 비교해요. 수도권 전체 화면에서는 서울 숫자를 빼 두었어요."
      : "최근 3개월 거래 기준이에요. 거래가 3건 미만인 지역은 회색으로 비워 뒀어요.";
    $("#scale").innerHTML = scaleHtml;
  }

  function drawSide() {
    const code = st.sel;
    if (!code) {
      const codes = Object.keys(map.regions).filter(inZoom);
      const ranked = codes.map(c => [c, regionValue(reg, c, st.metric, st.area)]).filter(x => x[1] != null).sort((a, b) => b[1] - a[1]);
      const list = (xs) => xs.map(([c, v]) => `<div data-c="${c}"><span>${esc(regionName(c))}</span><span>${fmtMetric(st.metric, v)}</span></div>`).join("");
      $("#side").innerHTML = `<h3>${st.zoom} · ${METRICS[st.metric]} 높은 곳</h3><div class="rank-list">${list(ranked.slice(0, 5))}</div>
        <h3 style="margin-top:16px">낮은 곳</h3><div class="rank-list">${list(ranked.slice(-5).reverse())}</div>
        <p class="note" style="margin-top:14px">지도에서 지역을 누르면 자세히 보여줘요.</p>`;
      return;
    }
    const r = reg.regions[code], h = reg.heat[code]?.[st.area] || reg.heat[code]?.["전체"];
    $("#side").innerHTML = `
      <div class="row" style="margin-bottom:0"><h2>${esc(regionName(code))} ${starR(code)}</h2><span class="spacer"></span><button class="btn" id="clearSel">닫기</button></div>
      <div class="note">${st.area === "전체" ? "모든 면적" : st.area} · 최근 3개월</div>
      <div class="kv">
        <div><div class="k">중위 평당가</div><div class="v">${h && h[0] >= 3 ? won(h[2]) : "-"}</div></div>
        <div><div class="k">중위 거래가</div><div class="v">${h && h[0] >= 3 ? won(h[1]) : "-"}</div></div>
        <div><div class="k">가격 1년 변화</div><div class="v">${r?.yoy != null ? pctHtml(r.yoy) : "-"}</div></div>
        <div><div class="k">거래 (최근 3개월)</div><div class="v">${h ? h[0].toLocaleString() + "건" : "-"}</div></div>
        <div><div class="k">거래량 변화</div><div class="v">${r?.vol != null ? pctHtml(r.vol) : "-"}</div></div>
        <div><div class="k">비교 거래 수</div><div class="v" style="font-size:14px">${r?.volN ? `${r.volN[0].toLocaleString()} ← ${r.volN[1].toLocaleString()}건` : "-"}</div></div>
      </div>
      <h3>중위 평당가 5년 추이</h3>
      <div id="sideChart"></div>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="toCompare">비교 추이에 추가</button>
        <button class="btn" id="toRank">이 지역 하락률 순위</button>
      </div>`;
    if (r) lineChart($("#sideChart"), {
      xs: reg.months, height: 170, yFmt: eokShort, label: "중위 평당가 추이",
      series: [{ name: regionName(code), color: "var(--series-1)", values: r.m.map(x => x[1] >= 3 ? x[3] : null) }],
      tipRows: (i) => r.m[i] ? `<div>중위 평당가 ${won(r.m[i][3])}</div><div class="note">${r.m[i][1]}건</div>` : "",
    });
    $("#clearSel").onclick = () => { st.sel = null; drawMap(); drawSide(); };
    $("#toCompare").onclick = () => { if (!st.picked.includes(code)) st.picked = [...st.picked.filter(x => x !== "수도권" || st.picked.length > 1), code].slice(-3); drawTrend(); $("#trend").scrollIntoView({ behavior: "smooth", block: "center" }); };
    $("#toRank").onclick = () => { rankState.sido = sidoOf(code); rankState.region = code; location.hash = "#/ranking"; };
  }

  function drawTrend() {
    const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];
    $("#chips").innerHTML = st.picked.map((c, i) => `<span class="chip"><i style="background:${COLORS[i]}"></i>${esc(reg.regions[c]?.name || c)}<button data-rm="${esc(c)}" title="빼기">×</button></span>`).join("");
    const xs = reg.months.slice(-st.range), cut = (m) => m.slice(-st.range);
    const pick = { ppy: (r) => r[3], price: (r) => r[2], n: (r) => r[1] }[st.tMetric];
    const series = st.picked.map((c, i) => ({ name: reg.regions[c]?.name || c, color: COLORS[i], values: cut(reg.regions[c]?.m || []).map(r => (st.tMetric !== "n" && r[1] < 3) ? null : pick(r)) }));
    lineChart($("#trend"), {
      xs, series, zeroBase: st.tMetric === "n", label: "지역 비교 추이", yFmt: st.tMetric === "n" ? (v) => v.toLocaleString() : eokShort,
      tipRows: (i) => st.picked.map((c, k) => { const r = cut(reg.regions[c]?.m || [])[i]; return r ? `<div><span class="k" style="background:${COLORS[k]}"></span>${esc(series[k].name)}: ${st.tMetric === "n" ? r[1] + "건" : won(st.tMetric === "ppy" ? r[3] : r[2]) + ` <span class="note">(${r[1]}건)</span>`}</div>` : ""; }).join(""),
    });
  }

  drawMap(); drawSide(); drawTrend();
  const segClick = (id, fn) => { $(id).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $(id).querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); fn(b.dataset.v); }; };
  segClick("#mMetric", (v) => { st.metric = v; $("#mArea").disabled = DIVERGING(v); drawMap(); drawSide(); });
  segClick("#zoom", (v) => { st.zoom = v; if (st.sel && !inZoom(st.sel)) st.sel = null; drawMap(); drawSide(); });
  segClick("#tMetric", (v) => { st.tMetric = v; drawTrend(); });
  segClick("#range", (v) => { st.range = +v; drawTrend(); });
  $("#mArea").disabled = DIVERGING(st.metric);
  $("#mArea").onchange = (e) => { st.area = reg.buckets[e.target.selectedIndex]; drawMap(); drawSide(); };
  $("#map").onclick = (e) => { const p = e.target.closest("[data-c]"); if (!p) return; st.sel = p.dataset.c === st.sel ? null : p.dataset.c; if (!inZoom(st.sel || "")) { if (st.sel) st.zoom = sidoOf(st.sel); $("#zoom").querySelectorAll("button").forEach(x => x.classList.toggle("on", x.dataset.v === st.zoom)); } drawMap(); drawSide(); };
  $("#map").onmousemove = (e) => {
    const p = e.target.closest("[data-c]"); if (!p) { hideTip(); return; }
    const c = p.dataset.c, h = reg.heat[c]?.[st.area];
    showTip(`<b>${esc(regionName(c))}</b><div>${METRICS[st.metric]}: ${fmtMetric(st.metric, regionValue(reg, c, st.metric, st.area))}</div><div class="note">최근 3개월 거래 ${h ? h[0].toLocaleString() : 0}건</div>`, e.pageX, e.pageY);
  };
  $("#map").onmouseleave = hideTip;
  $("#side").addEventListener("click", (e) => { const d = e.target.closest(".rank-list [data-c]"); if (!d) return; st.sel = d.dataset.c; drawMap(); drawSide(); });
  $("#addR").onchange = (e) => { const v = e.target.value; e.target.value = ""; if (!v || st.picked.includes(v)) return; st.picked = [...st.picked, v].slice(-3); drawTrend(); };
  $("#chips").onclick = (e) => { const b = e.target.closest("[data-rm]"); if (!b) return; st.picked = st.picked.filter(x => x !== b.dataset.rm); if (!st.picked.length) st.picked = ["수도권"]; drawTrend(); };
  window.onresize = () => { if (location.hash.startsWith("#/regions")) { drawTrend(); drawSide(); } };
}

// ------------------------------------------------------------------ 화면: 청약

const applyState = { status: "open", sido: "", remndr: true };
const RULES = { speculative: "투기과열", adjusted: "조정지역", priceCap: "분양가상한제", publicLand: "공공택지", redevelop: "정비사업" };

function applyStatus(n, today) {
  const d = n.dates || {};
  const start = d.special?.[0] || d.receipt?.[0] || d.rank1Local;
  const end = d.receipt?.[1] || d.rank2Local || d.rank1Etc || d.rank1Local || start;
  if (start && today < start) return "soon";
  if (end && today <= end) return "open";
  if (d.winner && today <= d.winner) return "wait";
  return "past";
}
const STATUS_NAME = { soon: "접수 예정", open: "접수 중", wait: "발표 대기", past: "지난 공고" };
const fmtDate = (s) => s ? `${+s.slice(5, 7)}.${+s.slice(8, 10)}` : "";
const fmtRange = (a) => !a ? "" : Array.isArray(a) ? (a[0] && a[1] && a[0] !== a[1] ? `${fmtDate(a[0])}~${fmtDate(a[1])}` : fmtDate(a[0] || a[1])) : fmtDate(a);
const firstOf = (a) => Array.isArray(a) ? a[0] : a;

function applyEvents(notices, today, days = 14) {
  const until = new Date(today); until.setDate(until.getDate() + days);
  const untilS = until.toISOString().slice(0, 10), ev = [];
  for (const n of notices) {
    const d = n.dates || {};
    const same = d.rank1Local && d.rank1Local === d.rank1Etc;
    const items = [["특별공급", firstOf(d.special)], [same ? "1순위" : "1순위 해당지역", d.rank1Local], ["1순위 기타지역", same ? null : d.rank1Etc], ["2순위", d.rank2Local],
                   ["당첨자 발표", d.winner]];
    if (n.kind === "remndr") items.splice(0, 4, ["무순위 접수", firstOf(d.receipt)]);
    for (const [label, date] of items) if (date && date >= today && date <= untilS) ev.push({ date, label, n });
  }
  return ev.sort((a, b) => a.date.localeCompare(b.date));
}

async function renderApply(app) {
  app.innerHTML = `<section class="panel"><div class="empty">불러오는 중…</div></section>`;
  const data = await load("apply.json");
  const today = LATEST.today, st = applyState;
  const all = data.notices || [];
  if (!all.length) { app.innerHTML = `<section class="panel"><div class="empty">아직 청약 공고를 받지 않았어요. 다음 자동 수집 뒤에 보여요.</div></section>`; return; }
  const seg = (id, items, cur) => `<div class="seg" id="${id}">${items.map(([v, l]) => `<button class="${v === cur ? "on" : ""}" data-v="${v}">${l}</button>`).join("")}</div>`;
  const counts = {}; for (const n of all) { const s = applyStatus(n, today); counts[s] = (counts[s] || 0) + 1; }
  app.innerHTML = `
    <section class="panel">
      <div class="row"><h2 style="margin:0">다가오는 청약 일정</h2><span class="spacer"></span><div class="seg" id="aDays"><button class="on" data-v="14">2주</button><button data-v="30">한 달</button></div></div>
      <div id="events"></div>
    </section>
    <section class="panel">
      <div class="row">
        ${seg("aStatus", [["open", `접수 중·예정 ${(counts.open || 0) + (counts.soon || 0)}`], ["wait", `발표 대기 ${counts.wait || 0}`], ["past", `지난 공고 ${counts.past || 0}`]], st.status)}
        ${seg("aSido", [["", "수도권"], ["서울", "서울"], ["경기", "경기"], ["인천", "인천"]], st.sido)}
        <label class="note"><input type="checkbox" id="aRem"${st.remndr ? " checked" : ""}> 무순위·잔여세대 포함</label>
      </div>
      <div id="notices"></div>
    </section>
    <p class="note">분양가는 주택형별 최고가예요. 평당 분양가는 전용면적 기준이고, '신축 시세'는 같은 지역에서 준공 5년 이내 아파트의 최근 3개월 중위 평당가(전용 기준)예요. 경쟁률·당첨 가점은 청약홈에 올라온 뒤에 보여요. 신청 전에는 반드시 청약홈 공고문을 확인하세요.</p>`;

  const drawEvents = () => {
    const ev = applyEvents(all.filter(n => (!st.sido || n.sido === st.sido) && (st.remndr || n.kind !== "remndr")), today, st.days || 14);
    if (!ev.length) { $("#events").innerHTML = `<div class="empty">이 기간에 잡힌 일정이 없어요</div>`; return; }
    let html = "", last = "";
    for (const e of ev) {
      if (e.date !== last) { const dd = new Date(e.date); html += `<div class="ev-date">${fmtDate(e.date)} <span>${"일월화수목금토"[dd.getDay()]}${e.date === today ? " · 오늘" : ""}</span></div>`; last = e.date; }
      html += `<div class="ev"><span class="ev-label">${e.label}</span><span class="link" data-notice="${esc(e.n.id)}">${esc(e.n.name)}</span><span class="note">${esc(e.n.sido)} · ${esc(e.n.ref?.name || "")}</span></div>`;
    }
    $("#events").innerHTML = html;
  };

  const typeTable = (n) => {
    const types = (n.types || []).filter(t => t.excl);
    if (!types.length) return "";
    const comp = n.competition || [], sc = n.scores || [];
    const rate = (t) => { const r = comp.find(c => c.type === t.type && String(c.rank) === "1" && /해당/.test(c.reside || "")) || comp.find(c => c.type === t.type && String(c.rank) === "1"); if (!r?.rate || r.rate === "-") return ""; const m = String(r.rate).match(/△\s*([\d,]+)/); return m ? `<span class="down">미달 ${m[1]}</span>` : `${r.rate} : 1`; };
    const sco = (t) => { const r = sc.find(c => c.type === t.type && /해당/.test(c.reside || "")) || sc.find(c => c.type === t.type); return r?.min && r.min !== "-" ? `${r.min}점 <span class="note">(평균 ${r.avg && r.avg !== "-" ? r.avg : "-"})</span>` : ""; };
    const newPpy = n.ref?.newPpy;
    const hasComp = comp.length || sc.length;
    return `<div class="tbl-wrap"><table><tr><th>주택형 (전용)</th><th class="num">공급</th><th class="num">분양가 (최고)</th><th class="num">평당 분양가</th><th class="num">신축 시세 대비</th>${hasComp ? `<th class="num">1순위 경쟁률</th><th class="num">당첨 최저 가점</th>` : ""}</tr>` +
      types.map(t => `<tr><td>${t.excl}㎡ (${pyeong(t.excl)}평) <span class="note">${esc(String(t.type).replace(/^0+/, ""))}</span></td><td class="num">${t.supply ?? ""}</td><td class="num"><b>${t.price ? won(t.price) : "-"}</b></td>
        <td class="num">${t.ppy ? won(t.ppy) : "-"}</td><td class="num">${t.ppy && newPpy ? pctHtml((t.ppy / newPpy - 1) * 100) : "-"}</td>${hasComp ? `<td class="num">${rate(t) || "-"}</td><td class="num">${sco(t) || "-"}</td>` : ""}</tr>`).join("") + `</table></div>`;
  };

  const drawNotices = () => {
    let list = all.filter(n => {
      const s = applyStatus(n, today);
      if (st.status === "open" ? !(s === "open" || s === "soon") : s !== st.status) return false;
      if (st.sido && n.sido !== st.sido) return false;
      if (!st.remndr && n.kind === "remndr") return false;
      return true;
    });
    list.sort((a, b) => st.status === "past" ? (b.dates?.notice || "").localeCompare(a.dates?.notice || "") : (firstOf(a.dates?.special) || firstOf(a.dates?.receipt) || "").localeCompare(firstOf(b.dates?.special) || firstOf(b.dates?.receipt) || ""));
    if (!list.length) { $("#notices").innerHTML = `<div class="empty">해당하는 공고가 없어요</div>`; return; }
    $("#notices").innerHTML = list.map(n => {
      const d = n.dates || {}, s = applyStatus(n, today);
      const badges = [n.kind === "remndr" ? "무순위·잔여" : "", ...Object.entries(RULES).filter(([k]) => n.rules?.[k]).map(([, v]) => v)].filter(Boolean).map(b => `<span class="badge b-new">${b}</span>`).join("");
      const steps = n.kind === "remndr"
        ? [["접수", d.receipt], ["당첨 발표", d.winner], ["계약", d.contract]]
        : [["특별공급", d.special], ["1순위 해당", d.rank1Local], ["1순위 기타", d.rank1Etc], ["2순위", d.rank2Local], ["당첨 발표", d.winner], ["계약", d.contract]];
      const tl = steps.filter(([, v]) => firstOf(v)).map(([l, v]) => { const date = firstOf(v); const cls = date < today ? "done" : date === today ? "now" : ""; return `<div class="step ${cls}"><div class="k">${l}</div><div class="v">${fmtRange(v)}</div></div>`; }).join("");
      return `<article class="notice" id="n-${esc(n.id)}">
        <div class="row" style="margin-bottom:4px"><span class="status s-${s}">${STATUS_NAME[s]}</span><h3 class="nm">${esc(n.name)}</h3>${badges}<span class="spacer"></span>${n.url ? `<a class="btn" href="${esc(n.url)}" target="_blank" rel="noopener">청약홈 공고</a>` : ""}</div>
        <div class="note">${esc(n.addr || "")} · ${n.households ? `${Number(n.households).toLocaleString()}세대` : ""}${n.moveIn ? ` · 입주 ${String(n.moveIn).slice(0, 4)}.${String(n.moveIn).slice(4, 6)}` : ""}${n.builder ? ` · ${esc(n.builder)}` : ""} · 모집공고 ${fmtDate(d.notice)}</div>
        <div class="timeline">${tl}</div>
        ${typeTable(n)}
        ${n.ref?.newPpy ? `<div class="note" style="margin-top:6px">${esc(n.ref.name)} 신축(5년 이내) 중위 평당가 ${won(n.ref.newPpy)} 기준</div>` : ""}
      </article>`;
    }).join("");
  };

  drawEvents(); drawNotices();
  const segClick = (id, fn) => { $(id).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $(id).querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); fn(b.dataset.v); }; };
  segClick("#aStatus", (v) => { st.status = v; drawNotices(); });
  segClick("#aDays", (v) => { st.days = +v; drawEvents(); });
  segClick("#aSido", (v) => { st.sido = v; drawEvents(); drawNotices(); });
  $("#aRem").onchange = (e) => { st.remndr = e.target.checked; drawEvents(); drawNotices(); };
  $("#events").onclick = (e) => {
    const l = e.target.closest("[data-notice]"); if (!l) return;
    const n = all.find(x => x.id === l.dataset.notice); if (!n) return;
    const s = applyStatus(n, today), want = s === "soon" ? "open" : s;
    if (st.status !== want) { st.status = want; $("#aStatus").querySelectorAll("button").forEach(x => x.classList.toggle("on", x.dataset.v === want)); drawNotices(); }
    document.getElementById(`n-${n.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
}

// ------------------------------------------------------------------ 화면: 단지 상세

async function renderComplex(app, sgg, cid) {
  app.innerHTML = `<section class="panel"><div class="empty">불러오는 중…</div></section>`;
  let c;
  try { c = (await load(`complex/${sgg}.json`))[cid]; } catch { c = null; }
  if (!c) { app.innerHTML = `<section class="panel"><div class="empty">단지 정보를 찾지 못했어요</div></section>`; return; }
  const areas = Object.entries(c.areas).sort((a, b) => b[1].n - a[1].n);
  let sel = areas.length ? areas[0][0] : null, onlyArea = true;
  const meta = { cid, sgg, apt: c.apt, dong: c.dong };
  app.innerHTML = `
    <div class="row"><button class="btn" onclick="history.back()">← 뒤로</button></div>
    <section class="panel">
      <div class="row" style="margin-bottom:4px"><h2 style="margin:0">${esc(c.apt)}</h2>${starC(meta)}</div>
      <div class="note">${esc(regionName(sgg))} ${esc(c.dong)} ${esc(c.jibun)}${c.built ? ` · ${c.built}년 준공` : ""} · <span class="link" data-go="#/regions/${esc(sgg)}">${esc(regionName(sgg))} 시세 보기</span></div>
    </section>
    <div class="row"><div class="seg" id="areaTabs" style="flex-wrap:wrap">${areas.map(([a, v]) => `<button class="tab${a === sel ? " on" : ""}" data-v="${a}">${a}㎡ (${pyeong(+a)}평) · ${v.n}건</button>`).join("")}</div></div>
    <section class="cards" id="cCards"></section>
    <section class="panel"><h2>월별 거래가</h2><div class="legend"><span><i style="background:var(--series-1)"></i>중위가</span><span><i style="background:var(--band);height:10px"></i>그 달 최저~최고</span></div><div id="cChart"></div></section>
    <section class="panel"><div class="row"><h2 style="margin:0">최근 거래</h2><span class="spacer"></span><label class="note"><input type="checkbox" id="onlyArea" checked> 선택한 면적만</label></div>
      <div class="tbl-wrap"><table id="cTbl"></table></div></section>`;
  const draw = () => {
    const a = c.areas[sel];
    if (a) {
      const lastP = a.last[0], peak = a.peak[0];
      $("#cCards").innerHTML = card("최고가", won(peak), a.peak[1]) + card("마지막 거래", won(lastP), `${a.last[1]} · ${a.last[2] ?? "-"}층`) +
        card("최고가 대비", pctHtml((lastP / peak - 1) * 100) || "-", "마지막 거래 기준") + card("보관 기간 거래", a.n.toLocaleString() + "건", `최근 ${LATEST.historyMonths}개월`);
      const first = a.series[0][0], months = [];
      for (let y = +first.slice(0, 4), m = +first.slice(4); ; m++) { if (m > 12) { y++; m = 1; } const ym = `${y}${String(m).padStart(2, "0")}`; months.push(ym); if (ym >= a.series[a.series.length - 1][0]) break; }
      const map = Object.fromEntries(a.series.map(s => [s[0], s]));
      lineChart($("#cChart"), {
        xs: months, label: "월별 중위 거래가", connectGaps: true, dots: months.length <= 24,
        series: [{ name: "중위가", color: SERIES[0], values: months.map(m => map[m]?.[1] ?? null) }],
        band: { lo: months.map(m => map[m]?.[2] ?? null), hi: months.map(m => map[m]?.[3] ?? null) },
        yFmt: eokShort,
        tipRows: (i) => { const s = map[months[i]]; return s ? `<div>중위가 ${won(s[1])}</div><div class="note">최저 ${won(s[2])} · 최고 ${won(s[3])} · ${s[4]}건</div>` : `<div class="note">거래 없음</div>`; },
      });
    }
    const rows = c.trades.filter(t => !onlyArea || String(Math.round(t[1])) === sel);
    $("#cTbl").innerHTML = rows.length ? `<tr><th>계약일</th><th class="num">전용(평)</th><th class="num">동</th><th class="num">층</th><th class="num">거래가</th><th>구분</th></tr>` +
      rows.map(t => `<tr><td>${t[0]}</td><td class="num">${t[1]}㎡ (${pyeong(t[1])})</td><td class="num">${esc(t[4])}</td><td class="num">${t[2] ?? ""}</td><td class="num"><b>${won(t[3])}</b>${t[6] ? `<span class="badge b-cancel">해제</span>` : ""}</td><td>${esc(t[5])}</td></tr>`).join("")
      : `<tr><td class="empty">거래가 없어요</td></tr>`;
  };
  draw();
  $("#areaTabs").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; sel = b.dataset.v; $("#areaTabs").querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x === b)); draw(); };
  $("#onlyArea").onchange = (e) => { onlyArea = e.target.checked; draw(); };
  window.onresize = () => { if (location.hash.startsWith("#/c/")) draw(); };
}

// ------------------------------------------------------------------ 라우터

async function route() {
  hideTip();
  const h = location.hash.replace(/^#\/?/, "");
  const [page, a, b] = h.split("/");
  document.querySelectorAll("#nav a").forEach(x => x.classList.toggle("on", x.dataset.route === (page || "home") || (page === "c" && false)));
  const app = $("#app");
  try {
    if (page === "watch") await renderWatch(app);
    else if (page === "apply") await renderApply(app);
    else if (page === "ranking") await renderRanking(app);
    else if (page === "regions") await renderRegions(app, a);
    else if (page === "c") await renderComplex(app, a, b);
    else await renderHome(app);
  } catch (err) {
    app.innerHTML = `<section class="panel"><div class="empty">데이터를 불러오지 못했어요 (${esc(err.message)})</div></section>`;
  }
  if (page !== "c") window.scrollTo(0, 0);
}

load("latest.json").then(d => {
  LATEST = d;
  TRADES = rowsToObjs(d.columns, d.trades);
  const hist = d.missingMonths?.length ? ` · 과거 자료 ${d.historyMonths}개월 보관 (채우는 중)` : ` · 과거 자료 ${d.historyMonths}개월 보관`;
  $("#meta").textContent = `${d.generatedAt} 집계 · 최근 3개월 거래 ${d.summary.total.toLocaleString()}건${hist}`;
  $("#src").textContent = d.source;
  window.addEventListener("hashchange", route);
  route();
}).catch(() => { $("#meta").textContent = "아직 데이터가 없어요. 첫 수집이 끝나면 표시돼요."; });
