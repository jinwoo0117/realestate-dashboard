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

let LATEST = null, TRADES = [], CPI = null;
// 물가 반영: 그 달 가격을 최근 달 돈 가치로 바꾼다 (소비자물가지수, 한국은행)
function real(ym, v) {
  if (!CPI || v == null) return null;
  const keys = CPI.keys; let k = ym; if (!(k in CPI.map)) k = keys.filter(x => x <= ym).at(-1) || keys[0];
  return v * CPI.last / CPI.map[k];
}
async function loadCpi() {
  if (CPI !== null) return CPI;
  const N = await load("news.json").catch(() => null), p = N?.indicators?.cpi?.points;
  CPI = p?.length >= 12 ? { map: Object.fromEntries(p), keys: p.map(x => x[0]), last: p.at(-1)[1], lastYm: p.at(-1)[0] } : false;
  return CPI;
}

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
    <div id="newsBrief"></div>
    <section class="cards">
      ${card("오늘 새로 올라온 거래", tracking ? s.newToday.toLocaleString() : "-", tracking ? "어제 이후 새로 신고된 건" : "첫 수집이라 내일부터 집계돼요", "new")}
      ${card("오늘 신고가", s.newHighToday.toLocaleString(), "같은 단지·면적 최고가 경신", "high")}
      ${card("최근 7일 거래", s.last7days.toLocaleString(), "계약일 기준, 늦게 더 늘어나요", "week")}
      <div class="card link" id="cancelCard" title="해제된 거래 목록 보기">${cardIc("cancel")}<div class="label">최근 7일 해제</div><div class="value">${s.cancelled.toLocaleString()}</div><div class="hint">계약 취소로 신고된 건 · 눌러서 목록 보기</div></div>
    </section>
    <section class="panel" id="glance"></section>
    <section class="panel" id="idxPanel"></section>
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
  renderNewsBrief($("#newsBrief"));
  renderIndexPanel($("#idxPanel"));
  renderGlance($("#glance"));
  $("#cancelCard").onclick = () => {
    homeState.view = "cancel"; homeState.shown = 100;
    $("#viewTabs").querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x.dataset.v === "cancel"));
    renderTable(); $("#viewTabs").scrollIntoView({ behavior: "smooth", block: "start" });
  };
}

const CARD_IC = {
  new: "M12 5v14M5 12h14", high: "M4 17l6-6 4 4 6-8M14 7h6v6", week: "M4 6h16v14H4zM4 10h16M9 3v4M15 3v4", cancel: "M6 6l12 12M18 6L6 18",
};
const cardIc = (k) => `<span class="card-ic"><svg viewBox="0 0 24 24"><path d="${CARD_IC[k]}"/></svg></span>`;
function card(label, value, hint, ic) {
  return `<div class="card">${ic ? cardIc(ic) : ""}<div class="label">${label}</div><div class="value">${value}</div>${hint ? `<div class="hint">${hint}</div>` : ""}</div>`;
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
  if (st.view === "cancel") rows.sort((a, b) => (b.cancelDate || "").localeCompare(a.cancelDate || ""));
  const tbl = $("#tbl");
  if (!rows.length) { tbl.innerHTML = `<tr><td class="empty">조건에 맞는 거래가 없어요</td></tr>`; $("#more").hidden = true; return; }
  tbl.innerHTML = `<tr><th></th><th>계약일</th><th>지역</th><th>아파트</th><th class="num">전용(평)</th><th class="num">층</th><th class="num">거래가</th><th class="num">직전 최고 대비</th><th>구분</th></tr>` +
    rows.slice(0, st.shown).map(t => {
      const diff = t.prevMax ? pctHtml((t.price / t.prevMax - 1) * 100) : "";
      const badges = (t.newHigh ? `<span class="badge b-high">신고가</span>` : "") + (t.firstSeen === LATEST.today ? `<span class="badge b-new">NEW</span>` : "") + (t.cancel ? `<span class="badge b-cancel">해제</span>` : "");
      return `<tr><td>${starC({ cid: t.cid, sgg: t.sgg, apt: t.apt, dong: t.dong })}</td><td>${t.date.slice(5)}</td><td>${esc(regionName(t.sgg))} ${esc(t.dong)}</td><td>${cLink(t.sgg, t.cid, t.apt)}${badges}</td>` +
        `<td class="num">${t.area}㎡ (${pyeong(t.area)})</td><td class="num">${t.floor ?? ""}</td><td class="num"><b>${won(t.price)}</b></td><td class="num">${diff}</td><td>${t.cancel ? `<span class="note">해제 ${esc(t.cancelDate || "")}</span>` : esc(t.type)}</td></tr>`;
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
    <p class="note">고른 지역과 단지는 홈 맨 위와 지역 시세 차트에 먼저 나와요. 목록 어디서든 ☆를 눌러도 추가돼요.</p>
    <section class="panel">
      <h2>알림 받기</h2>
      <p style="margin:0 0 10px;font-size:14px;line-height:1.6">관심 단지에 <b>새 거래·신고가</b>가 올라오거나 관심 지역에 <b>새 청약 공고</b>가 나오면 하루 두 번(오전 6시 30분, 오후 6시) 확인해서 알려줘요.
      알림은 GitHub 이슈 댓글로 오고, GitHub 앱이나 메일로 받을 수 있어요.</p>
      <ol class="steps">
        <li>위에서 관심 지역·단지를 고르세요.</li>
        <li>아래 버튼을 누르면 GitHub에 "관심 알림 설정" 이슈 작성 화면이 열려요. 내용은 이미 채워져 있으니 <b>Submit new issue</b>만 누르면 돼요.</li>
        <li>목록을 바꾸면 버튼을 다시 눌러 새 이슈를 만들고, 예전 이슈는 닫아 주세요. 가장 최근에 만든 열린 이슈를 따라가요.</li>
      </ol>
      <div class="row"><a class="btn" id="alertBtn" target="_blank" rel="noopener">GitHub에서 알림 설정 만들기</a><span class="note" id="alertNote"></span></div>
      <p class="note">휴대폰 알림을 받으려면 GitHub 앱에 로그인하고 알림을 켜 두세요. 저장소 주인이 만든 이슈만 읽어요.</p>
    </section>`;
  const [reg, idx, rank] = await Promise.all([load("regions.json"), load("complexes.json"), load("ranking.json")]);
  const R = rowsToObjs(rank.columns, rank.rows);
  const opts = ["수도권", "서울", "경기", "인천"].map(k => `<option value="${k}">${k} 전체</option>`).join("") +
    ["서울", "경기", "인천"].map(s => `<optgroup label="${s}">` + Object.entries(LATEST.regionNames).filter(([c, n]) => sidoOf(c) === s && reg.regions[c]).sort((a, b) => a[1].localeCompare(b[1], "ko")).map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join("") + `</optgroup>`).join("");
  $("#addRegion").innerHTML += opts;
  const draw = () => {
    const w = Watch.get();
    const cfg = { regions: w.regions, complexes: w.complexes.map(c => ({ cid: c.cid, sgg: c.sgg, apt: c.apt })), apply: true };
    const body = "대시보드에서 만든 관심 알림 설정이에요. 이 이슈에 알림이 댓글로 달려요.\n\n```json\n" + JSON.stringify(cfg, null, 1) + "\n```\n";
    $("#alertBtn").href = "https://github.com/jinwoo0117/realestate-dashboard/issues/new?" + new URLSearchParams({ title: "관심 알림 설정", body });
    $("#alertNote").textContent = `지역 ${w.regions.length}곳 · 단지 ${w.complexes.length}곳`;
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

const regState = { zoom: "수도권", metric: "chg", area: "전체", sel: null, picked: null, tMetric: "ppy", range: 60, period: "30" };
const METRICS = { chg: "가격 변화", hi: "신고가 건수", vn: "거래량 변화", jr: "전세가율", yoy: "1년 가격 변화", vol: "1년 거래량 변화", ppy: "중위 평당가", price: "중위 거래가" };
const WIN_METRICS = ["chg", "hi", "vn", "jr"];
const DIVERGING = (m) => ["yoy", "vol", "chg", "vn"].includes(m);
const winOf = (reg, code, area) => reg.win?.[regState.period]?.[area]?.[code];

function regionValue(reg, code, metric, area) {
  if (WIN_METRICS.includes(metric)) {
    const w = winOf(reg, code, area);
    if (!w) return null;
    if (metric === "chg") return w[0];
    if (metric === "hi") return w[2];
    if (metric === "jr") return w[5];
    return w[4] >= 10 ? Math.round((w[3] / w[4] - 1) * 1000) / 10 : null;
  }
  if (metric === "yoy") return reg.regions[code]?.yoy ?? null;
  if (metric === "vol") return reg.regions[code]?.vol ?? null;
  const v = reg.heat[code]?.[area];
  if (!v) return null;
  if (metric === "n") return v[0];
  if (v[0] < 3) return null;
  return metric === "price" ? v[1] : v[2];
}
const fmtMetric = (metric, v) => v == null ? "-" : (metric === "n" || metric === "hi") ? v.toLocaleString() + "건" : metric === "jr" ? v.toFixed(0) + "%" : metric === "chg" ? (v >= 0 ? "+" : "") + v.toFixed(1) + "%" : DIVERGING(metric) ? (v >= 0 ? "+" : "") + v.toFixed(metric === "vol" ? 0 : 1) + "%" : won(v);
const CUTS = { yoy: [-6, -3, -1, 1, 3, 6], vol: [-30, -15, -5, 5, 15, 30], vn: [-30, -15, -5, 5, 15, 30], chg: [-2, -1, -0.3, 0.3, 1, 2] };
const YOY_STEPS = ["n3", "n2", "n1", "0", "p1", "p2", "p3"];

async function renderRegions(app, focus) {
  app.innerHTML = `<section class="panel"><div class="empty">불러오는 중…</div></section>`;
  const [reg, map] = await Promise.all([load("regions.json"), fetch("map.json").then(r => r.json()), loadCpi()]);
  const st = regState;
  const watched = Watch.get().regions.filter(c => reg.regions[c]);
  if (!st.picked) st.picked = watched.length ? watched.slice(0, 3) : ["수도권"];
  if (focus && reg.regions[focus]) { st.sel = focus; if (/^\d+$/.test(focus)) st.zoom = sidoOf(focus); }
  if (!st.sel && watched.find(c => /^\d+$/.test(c))) st.sel = watched.find(c => /^\d+$/.test(c));

  const seg = (id, items, cur) => `<div class="seg" id="${id}">${items.map(([v, l]) => `<button class="${v === cur ? "on" : ""}" data-v="${v}">${l}</button>`).join("")}</div>`;
  app.innerHTML = `
    <section class="panel">
      <div class="row">
        ${seg("mMetric", Object.entries(METRICS).slice(0, 4), WIN_METRICS.includes(st.metric) ? st.metric : "")}
        <select id="mMore"><option value="">다른 지표…</option>${Object.entries(METRICS).slice(4).map(([k, l]) => `<option value="${k}"${k === st.metric ? " selected" : ""}>${l}</option>`).join("")}</select>
        <span class="spacer"></span>
        ${seg("zoom", ["수도권", "서울", "경기", "인천"].map(v => [v, v]), st.zoom)}
      </div>
      <div class="row">
        <span class="note">기간</span>${seg("mPeriod", [["30", "최근 30일 vs 직전 30일"], ["90", "최근 3개월 vs 직전 3개월"]], st.period)}
        <span class="note">전용</span>${seg("mArea", reg.buckets.map(b => [b, b]), st.area)}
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
        ${CPI ? `<label class="note"><input type="checkbox" id="realChk"${st.real ? " checked" : ""}> 물가 반영</label>` : ""}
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
      const showVal = DIVERGING(st.metric) || ["hi", "jr"].includes(st.metric);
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
    const pd = st.period === "30" ? "최근 30일" : "최근 3개월", pv = st.period === "30" ? "직전 30일" : "직전 3개월";
    $("#mapNote").innerHTML = st.metric === "chg" ? `가격 변화: ${pd}(계약일 기준) 중위가를 ${pv}와 비교해요. 같은 단지·같은 면적이 두 기간에 모두 거래된 경우만 짝지어 비교하고, 비교쌍이 5개 미만이면 비워요. 실제 거래가가 아닌 통계값이에요.`
      : st.metric === "hi" ? `신고가 건수: ${pd} 거래 중 같은 단지·같은 면적의 이전 최고가(보관 기간 ${LATEST.historyMonths}개월 안)를 넘은 거래 수예요.`
      : st.metric === "vn" ? `거래량 변화: ${pd} 거래 수를 ${pv}와 비교해요. 최근 거래는 신고가 늦게 들어와서 처음엔 적게 보이다가 늘어나요.`
      : st.metric === "jr" ? `전세가율: 최근 6개월 같은 단지·같은 면적의 전세 중위 보증금 ÷ 매매 중위가예요. 매매와 전세가 모두 있는 단지가 5곳 이상인 지역만 보여줘요.${LATEST.rentMonths ? "" : " 전세 자료를 모으는 중이라 아직 비어 있어요."}`
      : st.metric === "vol"
      ? `거래량 변화는 ${vm[0].map(ymLabel).join("·")} 거래 수를 1년 전 ${vm[1].map(ymLabel).join("·")}와 비교해요. 이번 달은 신고가 다 들어오지 않아 뺐어요. 수도권 전체 화면에서는 서울 숫자가 겹쳐서 빼 두었으니 '서울'을 눌러 보세요.`
      : st.metric === "yoy" ? "가격 1년 변화는 최근 3개월 중위 평당가를 1년 전 같은 3개월과 비교해요. 수도권 전체 화면에서는 서울 숫자를 빼 두었어요."
      : "최근 3개월 거래 기준이에요. 거래가 3건 미만인 지역은 회색으로 비워 뒀어요.";
    $("#scale").innerHTML = scaleHtml;
  }

  function drawSide() {
    const code = st.sel;
    if (!code) {
      const codes = Object.keys(map.regions).filter(inZoom);
      const ranked = codes.map(c => [c, regionValue(reg, c, st.metric, st.area)]).filter(x => x[1] != null && (st.metric !== "chg" || (winOf(reg, x[0], st.area)?.[1] || 0) >= 10)).sort((a, b) => b[1] - a[1]);
      const list = (xs) => xs.map(([c, v]) => `<div data-c="${c}"><span>${esc(regionName(c))}</span><span>${fmtMetric(st.metric, v)}</span></div>`).join("");
      $("#side").innerHTML = `<h3>${st.zoom} · ${METRICS[st.metric]} 높은 곳</h3><div class="rank-list">${list(ranked.slice(0, 5))}</div>
        <h3 style="margin-top:16px">낮은 곳</h3><div class="rank-list">${list(ranked.slice(-5).reverse())}</div>
        <p class="note" style="margin-top:14px">지도에서 지역을 누르면 자세히 보여줘요.</p>`;
      return;
    }
    const r = reg.regions[code], h = reg.heat[code]?.[st.area] || reg.heat[code]?.["전체"];
    $("#side").innerHTML = `
      <div class="row" style="margin-bottom:0"><h2>${esc(regionName(code))} ${starR(code)}</h2><span class="spacer"></span><button class="btn" id="clearSel">닫기</button></div>
      <div class="note">${st.area === "전체" ? "모든 면적" : st.area} · ${st.period === "30" ? "최근 30일" : "최근 3개월"} 기준</div>
      <div class="kv kv4">${(() => { const w = winOf(reg, code, st.area) || []; return `
        <div><div class="k">가격 변화</div><div class="v">${w[0] != null ? pctHtml(w[0]) : "-"}</div><div class="note">비교쌍 ${w[1] ?? 0}</div></div>
        <div><div class="k">신고가</div><div class="v">${w[2] ?? 0}건</div></div>
        <div><div class="k">거래량</div><div class="v">${w[4] >= 10 ? pctHtml((w[3] / w[4] - 1) * 100) : "-"}</div><div class="note">${w[3] ?? 0}건 ← ${w[4] ?? 0}건</div></div>
        <div><div class="k">전세가율</div><div class="v">${w[5] != null ? w[5].toFixed(1) + "%" : "-"}</div></div>`; })()}</div>
      <div class="row"><a class="btn" href="#/trades/${esc(code)}">${esc(regionName(code))} 실거래 보기 →</a><a class="btn" href="#/explore/${esc(code)}">지역 탐색 →</a></div>
      <h3 style="margin-top:6px">최근 3개월</h3>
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
      <div class="note" id="sideIdx"></div>
      <p class="note">물가 반영: 소비자물가지수로 예전 가격을 지금 돈 가치로 바꾼 값이에요. 주황선이 내려가면 물가를 감안하면 실제로 싸진 거예요.</p>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="toCompare">비교 추이에 추가</button>
        <button class="btn" id="toRank">이 지역 하락률 순위</button>
        <a class="btn" href="#/schools/${esc(code)}">이 지역 학교</a>
      </div>`;
    if (r) {
      const nominal = r.m.map(x => x[1] >= 3 ? x[3] : null);
      const series = [{ name: "실제 가격", color: "var(--series-1)", values: nominal }];
      if (CPI) series.push({ name: "물가 반영", color: "var(--series-2)", values: nominal.map((v, i) => real(reg.months[i], v)) });
      lineChart($("#sideChart"), {
        xs: reg.months, height: 190, yFmt: eokShort, label: "중위 평당가 추이", series,
        tipRows: (i) => r.m[i] ? `<div>중위 평당가 ${won(r.m[i][3])}</div>${CPI && nominal[i] ? `<div>지금 돈 가치로 ${won(series[1].values[i])}</div>` : ""}<div class="note">${r.m[i][1]}건</div>` : "",
      });
      const idx = reg.idx?.[code];
      if (idx && idx.length > 1) { const a = idx.at(-1), b = idx.at(-2); $("#sideIdx").innerHTML = `실거래 지수 ${ymLabel(a[0])} ${pctHtml((a[1] / b[1] - 1) * 100)} (전월 대비, ${a[2]}쌍 비교)`; }
    }
    $("#clearSel").onclick = () => { st.sel = null; drawMap(); drawSide(); };
    $("#toCompare").onclick = () => { if (!st.picked.includes(code)) st.picked = [...st.picked.filter(x => x !== "수도권" || st.picked.length > 1), code].slice(-3); drawTrend(); $("#trend").scrollIntoView({ behavior: "smooth", block: "center" }); };
    $("#toRank").onclick = () => { rankState.sido = sidoOf(code); rankState.region = code; location.hash = "#/ranking"; };
  }

  function drawTrend() {
    const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];
    $("#chips").innerHTML = st.picked.map((c, i) => `<span class="chip"><i style="background:${COLORS[i]}"></i>${esc(reg.regions[c]?.name || c)}<button data-rm="${esc(c)}" title="빼기">×</button></span>`).join("");
    const xs = reg.months.slice(-st.range), cut = (m) => m.slice(-st.range);
    const pick = { ppy: (r) => r[3], price: (r) => r[2], n: (r) => r[1] }[st.tMetric];
    const conv = (r, v) => st.real && st.tMetric !== "n" ? real(r[0], v) : v;
    const series = st.picked.map((c, i) => ({ name: reg.regions[c]?.name || c, color: COLORS[i], values: cut(reg.regions[c]?.m || []).map(r => (st.tMetric !== "n" && r[1] < 3) ? null : conv(r, pick(r))) }));
    lineChart($("#trend"), {
      xs, series, zeroBase: st.tMetric === "n", label: "지역 비교 추이", yFmt: st.tMetric === "n" ? (v) => v.toLocaleString() : eokShort,
      tipRows: (i) => st.picked.map((c, k) => { const r = cut(reg.regions[c]?.m || [])[i]; return r ? `<div><span class="k" style="background:${COLORS[k]}"></span>${esc(series[k].name)}: ${st.tMetric === "n" ? r[1] + "건" : (series[k].values[i] == null ? "-" : won(series[k].values[i])) + ` <span class="note">(${r[1]}건${st.real ? ", 물가 반영" : ""})</span>`}</div>` : ""; }).join(""),
    });
  }

  drawMap(); drawSide(); drawTrend();
  const segClick = (id, fn) => { $(id).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $(id).querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); fn(b.dataset.v); }; };
  segClick("#mMetric", (v) => { st.metric = v; $("#mMore").value = ""; drawMap(); drawSide(); });
  $("#mMore").onchange = (e) => { if (!e.target.value) return; st.metric = e.target.value; $("#mMetric").querySelectorAll("button").forEach(x => x.classList.remove("on")); drawMap(); drawSide(); };
  segClick("#mPeriod", (v) => { st.period = v; drawMap(); drawSide(); });
  segClick("#zoom", (v) => { st.zoom = v; if (st.sel && !inZoom(st.sel)) st.sel = null; drawMap(); drawSide(); });
  segClick("#tMetric", (v) => { st.tMetric = v; drawTrend(); });
  segClick("#range", (v) => { st.range = +v; drawTrend(); });
  if ($("#realChk")) $("#realChk").onchange = (e) => { st.real = e.target.checked; drawTrend(); };
  segClick("#mArea", (v) => { st.area = v; drawMap(); drawSide(); });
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

const applyState = { status: "open", sido: "", remndr: true, month: null, day: null, scoreSido: "" };
const RULES = { speculative: "투기과열", adjusted: "조정지역", priceCap: "분양가상한제", publicLand: "공공택지", redevelop: "정비사업" };
const EV_KIND = { "특별공급": "sp", "1순위": "r1", "1순위 해당지역": "r1", "1순위 기타지역": "r1", "2순위": "r2", "무순위 접수": "rm", "당첨자 발표": "win" };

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
const ymd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;

function noticeEvents(n) {
  const d = n.dates || {}, out = [];
  if (n.kind === "remndr") {
    if (firstOf(d.receipt)) out.push(["무순위 접수", firstOf(d.receipt)]);
  } else {
    const same = d.rank1Local && d.rank1Local === d.rank1Etc;
    if (firstOf(d.special)) out.push(["특별공급", firstOf(d.special)]);
    if (d.rank1Local) out.push([same ? "1순위" : "1순위 해당지역", d.rank1Local]);
    if (d.rank1Etc && !same) out.push(["1순위 기타지역", d.rank1Etc]);
    if (d.rank2Local) out.push(["2순위", d.rank2Local]);
  }
  if (d.winner) out.push(["당첨자 발표", d.winner]);
  return out.map(([label, date]) => ({ label, date, n }));
}

// ---- 내 가점 (청약 가점제 84점 만점, 대략 계산) ----
const MyScore = {
  get() { try { return JSON.parse(localStorage.getItem("myscore-v1")) || null; } catch { return null; } },
  save(v) { localStorage.setItem("myscore-v1", JSON.stringify(v)); },
  calc(v) {
    if (!v) return null;
    const home = v.owner ? 0 : (v.homeless < 1 ? 2 : 2 * (Math.min(Math.floor(v.homeless), 15) + 1));
    const fam = 5 + 5 * Math.min(v.family, 6);
    const acct = (m) => m < 0.5 ? 1 : m < 1 ? 2 : Math.min(17, Math.floor(m) + 2);
    let bank = acct(v.account);
    if (v.spouse > 0) bank = Math.min(17, bank + Math.min(3, Math.floor(acct(v.spouse) / 2)));
    return { home, fam, bank, total: home + fam + bank };
  },
};
const scoreNum = (x) => { const v = parseFloat(x); return Number.isFinite(v) && v > 0 ? v : null; };
function bestScore(n, type) {
  const sc = (n.scores || []).filter(c => (!type || c.type === type) && scoreNum(c.min) != null);
  return sc.find(c => /해당/.test(c.reside || "")) || sc[0] || null;
}
function rateOf(n, type) {
  const comp = n.competition || [];
  const r = comp.find(c => c.type === type && String(c.rank) === "1" && /해당/.test(c.reside || "")) || comp.find(c => c.type === type && String(c.rank) === "1");
  if (!r?.rate || r.rate === "-") return null;
  const m = String(r.rate).match(/△\s*([\d,]+)/);
  return m ? { short: true, text: `미달 ${m[1]}` } : { short: false, text: `${r.rate} : 1`, v: parseFloat(r.rate) };
}

async function renderApply(app) {
  app.innerHTML = `<section class="panel"><div class="empty">불러오는 중…</div></section>`;
  const data = await load("apply.json");
  const today = LATEST.today, st = applyState;
  const all = data.notices || [];
  if (!all.length) { app.innerHTML = `<section class="panel"><div class="empty">아직 청약 공고를 받지 않았어요. 다음 자동 수집 뒤에 보여요.</div></section>`; return; }
  if (!st.month) st.month = today.slice(0, 7);
  if (!st.day) {  // 오늘 일정이 없으면 가장 가까운 일정 날짜를 먼저 보여준다
    const next = all.flatMap(noticeEvents).map(e => e.date).filter(d => d >= today).sort()[0];
    st.day = next || today; st.month = st.day.slice(0, 7);
  }
  const seg = (id, items, cur) => `<div class="seg" id="${id}">${items.map(([v, l]) => `<button class="${v === cur ? "on" : ""}" data-v="${v}">${l}</button>`).join("")}</div>`;
  const counts = {}; for (const n of all) { const s = applyStatus(n, today); counts[s] = (counts[s] || 0) + 1; }
  const visible = () => all.filter(n => (!st.sido || n.sido === st.sido) && (st.remndr || n.kind !== "remndr"));

  app.innerHTML = `
    <div class="row">
      ${seg("aSido", [["", "수도권"], ["서울", "서울"], ["경기", "경기"], ["인천", "인천"]], st.sido)}
      <label class="note"><input type="checkbox" id="aRem"${st.remndr ? " checked" : ""}> 무순위·잔여세대 포함</label>
    </div>
    <div class="apply-top">
      <section class="panel">
        <div class="row"><button class="btn" id="calPrev">‹</button><h2 style="margin:0" id="calTitle"></h2><button class="btn" id="calNext">›</button><span class="spacer"></span><button class="btn" id="calToday">오늘</button></div>
        <div class="cal" id="cal"></div>
        <div class="legend" style="margin-top:10px">${[["sp", "특별공급"], ["r1", "1순위"], ["r2", "2순위"], ["rm", "무순위"], ["win", "당첨 발표"]].map(([k, l]) => `<span><i class="ev-dot k-${k}"></i>${l}</span>`).join("")}</div>
      </section>
      <section class="panel"><div id="dayList"></div></section>
    </div>
    <section class="panel" id="myScore"></section>
    <section class="panel">
      <div class="row">${seg("aStatus", [["open", `접수 중·예정 ${(counts.open || 0) + (counts.soon || 0)}`], ["wait", `발표 대기 ${counts.wait || 0}`], ["past", `지난 공고 ${counts.past || 0}`]], st.status)}
        <span class="spacer"></span><span class="note">공고를 누르면 주택형별 분양가·경쟁률·가점이 펼쳐져요</span></div>
      <div id="notices"></div>
    </section>
    <section class="panel">
      <h2>최근 당첨 가점 모아보기</h2>
      <p class="note" style="margin-top:-6px">지난 공고의 주택형별 당첨 최저 가점(해당지역)이에요. 내 가점을 넣으면 넘는 곳에 표시돼요.</p>
      <div class="tbl-wrap"><table id="scoreTbl"></table></div>
    </section>
    <p class="note">분양가는 주택형별 최고가, 평당 분양가는 전용면적 기준이에요. '신축 시세'는 같은 지역 준공 5년 이내 아파트의 최근 3개월 중위 평당가예요. 내 가점은 이 브라우저에만 저장되고, 대략 계산이니 신청 전에 <a href="https://www.applyhome.co.kr" target="_blank" rel="noopener">청약홈</a>에서 꼭 확인하세요.</p>`;

  // ---- 달력 ----
  const drawCal = () => {
    const [y, m] = st.month.split("-").map(Number);
    $("#calTitle").textContent = `${y}년 ${m}월`;
    const first = new Date(y, m - 1, 1), start = new Date(first); start.setDate(1 - first.getDay());
    const evs = visible().flatMap(noticeEvents);
    const byDay = {}; for (const e of evs) (byDay[e.date] ||= []).push(e);
    let html = `<div class="cal-head">${"일월화수목금토".split("").map(d => `<div>${d}</div>`).join("")}</div><div class="cal-grid">`;
    for (let i = 0; i < 42; i++) {
      const dt = new Date(start); dt.setDate(start.getDate() + i);
      const key = ymd(dt), list = byDay[key] || [], other = dt.getMonth() !== m - 1;
      if (i >= 35 && other) break;
      const kinds = [...new Set(list.map(e => EV_KIND[e.label] || "etc"))];
      html += `<button class="cal-day${other ? " other" : ""}${key === today ? " today" : ""}${key === st.day ? " sel" : ""}${dt.getDay() === 0 ? " sun" : ""}" data-d="${key}">
        <span class="dn">${dt.getDate()}</span>
        ${list.length ? `<span class="dots">${kinds.map(k => `<i class="ev-dot k-${k}"></i>`).join("")}</span><span class="cnt">${list.length}건</span>` : ""}
      </button>`;
    }
    $("#cal").innerHTML = html + "</div>";
  };
  const drawDay = () => {
    const list = visible().flatMap(noticeEvents).filter(e => e.date === st.day);
    const dd = new Date(st.day);
    const head = `<h2>${+st.day.slice(5, 7)}월 ${+st.day.slice(8)}일 ${"일월화수목금토"[dd.getDay()]}요일${st.day === today ? " · 오늘" : ""}</h2>`;
    if (!list.length) { $("#dayList").innerHTML = head + `<div class="empty">이 날은 청약 일정이 없어요</div>`; return; }
    const order = ["특별공급", "1순위", "1순위 해당지역", "1순위 기타지역", "2순위", "무순위 접수", "당첨자 발표"];
    list.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
    $("#dayList").innerHTML = head + list.map(e => {
      const t = (e.n.types || []).filter(x => x.price);
      const prices = t.map(x => x.price);
      const ppy = t.map(x => x.ppy).filter(Boolean);
      const newPpy = e.n.ref?.newPpy;
      const vs = ppy.length && newPpy ? (Math.min(...ppy) / newPpy - 1) * 100 : null;
      return `<div class="day-ev"><span class="ev-label k-${EV_KIND[e.label] || "etc"}">${e.label}</span>
        <div class="grow"><span class="link" data-notice="${esc(e.n.id)}">${esc(e.n.name)}</span>
        <div class="sub">${esc(e.n.ref?.name || e.n.sido)}${e.n.households ? ` · ${Number(e.n.households).toLocaleString()}세대` : ""}${prices.length ? ` · ${won(Math.min(...prices))}${prices.length > 1 && Math.max(...prices) !== Math.min(...prices) ? `~${won(Math.max(...prices))}` : ""}` : ""}${vs != null ? ` · 신축 시세 대비 ${pctHtml(vs)}` : ""}</div></div></div>`;
    }).join("");
  };

  // ---- 내 가점 ----
  const drawMyScore = () => {
    const v = MyScore.get() || { owner: false, homeless: 0, family: 0, account: 0, spouse: 0 };
    const r = MyScore.calc(MyScore.get());
    $("#myScore").innerHTML = `
      <div class="row"><h2 style="margin:0">내 청약 가점</h2><span class="spacer"></span>${r ? `<span class="score-big">${r.total}<small>/84점</small></span>` : ""}</div>
      <div class="score-form">
        <label>무주택 기간 <span class="note">(만 30세 또는 혼인 이후)</span><div><input type="number" id="sHome" min="0" max="40" step="1" value="${v.homeless}"> 년 <label class="note"><input type="checkbox" id="sOwner"${v.owner ? " checked" : ""}> 집이 있어요</label></div></label>
        <label>부양가족 <span class="note">(본인 제외)</span><div><input type="number" id="sFam" min="0" max="10" value="${v.family}"> 명</div></label>
        <label>청약통장 가입 기간<div><input type="number" id="sAcc" min="0" max="40" step="0.5" value="${v.account}"> 년</div></label>
        <label>배우자 통장 가입 기간 <span class="note">(최대 3점 합산)</span><div><input type="number" id="sSp" min="0" max="40" step="0.5" value="${v.spouse}"> 년</div></label>
      </div>
      ${r ? `<div class="score-bars">${[["무주택 기간", r.home, 32], ["부양가족", r.fam, 35], ["통장 가입 기간", r.bank, 17]].map(([l, x, mx]) => `<div><span>${l}</span><div class="sbar"><i style="width:${x / mx * 100}%"></i></div><b>${x}<small>/${mx}</small></b></div>`).join("")}</div>`
           : `<p class="note">값을 넣으면 점수를 계산하고, 지난 공고 당첨 가점과 비교해 드려요.</p>`}
      <details class="famchk"><summary>부양가족이 몇 명인지 헷갈리면: 자가진단</summary>
        <div class="fam-grid">
          <label class="f chk"><input type="checkbox" id="fSp"> 배우자가 있어요 <small>(따로 살아도 인정)</small></label>
          <label class="f chk"><input type="checkbox" id="fHead"> 내가 세대주예요 <small>(부모님을 부양가족으로 넣으려면 필요)</small></label>
          <label class="f"><span>부모·조부모 (배우자 쪽 포함)</span><span class="inp"><input type="number" id="fPar" min="0" value="0"><em>명</em></span><small>나 또는 배우자와 같은 주민등록표에 3년 이상 계속 올라 있고, 그분들과 배우자 모두 집이 없어야 해요</small></label>
          <label class="f"><span>미혼 자녀 (만 30세 미만)</span><span class="inp"><input type="number" id="fKid" min="0" value="0"><em>명</em></span><small>태아도 인정돼요(임신 증명 필요)</small></label>
          <label class="f"><span>만 30세 이상 미혼 자녀</span><span class="inp"><input type="number" id="fKid30" min="0" value="0"><em>명</em></span><small>나와 같은 주민등록표에 1년 이상 계속 올라 있을 때만</small></label>
          <label class="f"><span>미혼 손자녀</span><span class="inp"><input type="number" id="fGrand" min="0" value="0"><em>명</em></span><small>그 부모(내 자녀)가 모두 사망한 경우만</small></label>
        </div>
        <div class="row" style="margin-top:10px"><b id="famRes"></b><span class="spacer"></span><button class="btn" id="famApply">이 값으로 가점에 반영</button></div>
        <p class="note">주택공급에 관한 규칙 기준 요약이에요. 이혼한 배우자, 해외 체류 기간, 직계존속의 주택 소유 등 예외가 많으니 공고문과 청약홈 자격 확인으로 꼭 다시 확인하세요.</p>
      </details>`;
    const save = () => {
      MyScore.save({ owner: $("#sOwner").checked, homeless: +$("#sHome").value || 0, family: +$("#sFam").value || 0, account: +$("#sAcc").value || 0, spouse: +$("#sSp").value || 0 });
      drawMyScore(); drawNotices(); drawScores();
    };
    $("#myScore").querySelectorAll(".score-form input").forEach(i => i.onchange = save);
    const famCount = () => {
      const n = (id) => Math.max(0, +$(id).value || 0);
      return ($("#fSp").checked ? 1 : 0) + ($("#fHead").checked ? n("#fPar") : 0) + n("#fKid") + n("#fKid30") + n("#fGrand");
    };
    const famShow = () => {
      const c = famCount(), lost = !$("#fHead").checked && +$("#fPar").value > 0;
      $("#famRes").innerHTML = `부양가족 ${c}명 → ${5 + 5 * Math.min(c, 6)}점` + (lost ? ` <span class="note">(세대주가 아니라 부모님은 빠졌어요)</span>` : "");
    };
    $("#myScore").querySelectorAll(".famchk input").forEach(i => i.oninput = famShow);
    famShow();
    $("#famApply").onclick = () => { $("#sFam").value = famCount(); save(); };
  };

  // ---- 공고 목록 ----
  const typeTable = (n, my) => {
    const types = (n.types || []).filter(t => t.excl);
    if (!types.length) return "";
    const newPpy = n.ref?.newPpy, hasComp = (n.competition || []).length || (n.scores || []).length;
    return `<div class="tbl-wrap"><table><tr><th>주택형 (전용)</th><th class="num">공급</th><th class="num">분양가 (최고)</th><th class="num">평당 분양가</th><th class="num">신축 시세 대비</th>${hasComp ? `<th class="num">1순위 경쟁률</th><th class="num">당첨 가점 (최저 / 평균 / 최고)</th>` : ""}</tr>` +
      types.map(t => {
        const sc = bestScore(n, t.type), rt = rateOf(n, t.type), mn = sc ? scoreNum(sc.min) : null;
        const ok = my && mn != null ? (my.total >= mn ? `<span class="badge b-ok">내 점수로 가능</span>` : `<span class="badge b-no">${Math.ceil(mn - my.total)}점 부족</span>`) : "";
        return `<tr><td>${t.excl}㎡ (${pyeong(t.excl)}평) <span class="note">${esc(String(t.type).trim().replace(/^0+/, ""))}</span></td><td class="num">${t.supply ?? ""}</td><td class="num"><b>${t.price ? won(t.price) : "-"}</b></td>
        <td class="num">${t.ppy ? won(t.ppy) : "-"}</td><td class="num">${t.ppy && newPpy ? pctHtml((t.ppy / newPpy - 1) * 100) : "-"}</td>
        ${hasComp ? `<td class="num">${rt ? (rt.short ? `<span class="down">${rt.text}</span>` : rt.text) : "-"}</td><td class="num">${mn != null ? `<b class="score-pill">${sc.min}</b> / ${sc.avg ?? "-"} / ${sc.max ?? "-"} ${ok}` : "-"}</td>` : ""}</tr>`;
      }).join("") + `</table></div>`;
  };
  const drawNotices = () => {
    const my = MyScore.calc(MyScore.get());
    const list = visible().filter(n => { const s = applyStatus(n, today); return st.status === "open" ? (s === "open" || s === "soon") : s === st.status; });
    list.sort((a, b) => st.status === "past" ? (b.dates?.notice || "").localeCompare(a.dates?.notice || "") : (firstOf(a.dates?.special) || firstOf(a.dates?.receipt) || a.dates?.rank1Local || "").localeCompare(firstOf(b.dates?.special) || firstOf(b.dates?.receipt) || b.dates?.rank1Local || ""));
    if (!list.length) { $("#notices").innerHTML = `<div class="empty">해당하는 공고가 없어요</div>`; return; }
    $("#notices").innerHTML = list.map(n => {
      const d = n.dates || {}, s = applyStatus(n, today);
      const next = noticeEvents(n).find(e => e.date >= today);
      const t = (n.types || []).filter(x => x.price), prices = t.map(x => x.price), ppy = t.map(x => x.ppy).filter(Boolean);
      const newPpy = n.ref?.newPpy, vs = ppy.length && newPpy ? (Math.min(...ppy) / newPpy - 1) * 100 : null;
      const sc = bestScore(n), mn = sc ? Math.min(...(n.scores || []).filter(c => /해당/.test(c.reside || "") && scoreNum(c.min) != null).map(c => scoreNum(c.min))) : null;
      const rates = t.map(x => rateOf(n, x.type)).filter(r => r && !r.short).map(r => r.v);
      const badges = [n.kind === "remndr" ? "무순위·잔여" : "", ...Object.entries(RULES).filter(([k]) => n.rules?.[k]).map(([, v]) => v)].filter(Boolean).map(b => `<span class="badge b-new">${b}</span>`).join("");
      const steps = n.kind === "remndr" ? [["접수", d.receipt], ["당첨 발표", d.winner], ["계약", d.contract]]
        : [["특별공급", d.special], ["1순위", d.rank1Local], ["2순위", d.rank2Local], ["당첨 발표", d.winner], ["계약", d.contract]];
      const tl = steps.filter(([, v]) => firstOf(v)).map(([l, v]) => { const date = firstOf(v); const cls = date < today ? "done" : date === today ? "now" : ""; return `<div class="step ${cls}"><div class="k">${l}</div><div class="v">${fmtRange(v)}</div></div>`; }).join("");
      return `<details class="notice" id="n-${esc(n.id)}">
        <summary>
          <div class="n-main">
            <div class="n-title"><span class="status s-${s}">${STATUS_NAME[s]}</span><b>${esc(n.name)}</b>${badges}</div>
            <div class="note">${esc(n.ref?.name || n.sido)} · ${n.households ? `${Number(n.households).toLocaleString()}세대` : ""}${next ? ` · 다음: <b class="next">${next.label} ${fmtDate(next.date)}</b>` : ""}</div>
          </div>
          <div class="n-facts">
            <div><span>분양가</span><b>${prices.length ? won(Math.min(...prices)) + (Math.max(...prices) !== Math.min(...prices) ? "~" : "") : "-"}</b></div>
            <div><span>신축 시세 대비</span><b>${vs != null ? pctHtml(vs) : "-"}</b></div>
            ${s === "past" || s === "wait" ? `<div><span>1순위 경쟁률</span><b>${rates.length ? `최고 ${Math.max(...rates).toFixed(1)}:1` : (n.competition || []).length ? `<span class="down">미달</span>` : "-"}</b></div>
            <div><span>최저 가점</span><b>${mn != null && Number.isFinite(mn) ? `<span class="score-pill">${mn}점</span>${my ? (my.total >= mn ? ` <span class="badge b-ok">가능</span>` : "") : ""}` : "-"}</b></div>` : ""}
          </div>
        </summary>
        <div class="n-body">
          <div class="note">${esc(n.addr || "")}${n.moveIn ? ` · 입주 ${String(n.moveIn).slice(0, 4)}.${String(n.moveIn).slice(4, 6)}` : ""}${n.builder ? ` · ${esc(n.builder)}` : ""} · 모집공고 ${fmtDate(d.notice)}
            ${n.url ? ` · <a href="${esc(n.url)}" target="_blank" rel="noopener">청약홈 공고 보기</a>` : ""}</div>
          <div class="timeline">${tl}</div>
          ${typeTable(n, my)}
        </div>
      </details>`;
    }).join("");
  };

  // ---- 당첨 가점 모아보기 ----
  const drawScores = () => {
    const my = MyScore.calc(MyScore.get());
    const rows = [];
    for (const n of visible()) for (const c of n.scores || []) {
      if (!/해당/.test(c.reside || "")) continue;
      const mn = scoreNum(c.min); if (mn == null) continue;
      const t = (n.types || []).find(x => x.type === c.type);
      rows.push({ n, c, mn, t, rt: rateOf(n, c.type) });
    }
    rows.sort((a, b) => (b.n.dates?.winner || "").localeCompare(a.n.dates?.winner || "") || a.mn - b.mn);
    $("#scoreTbl").innerHTML = rows.length ? `<tr><th>발표</th><th>단지</th><th>지역</th><th class="num">주택형</th><th class="num">분양가</th><th class="num">경쟁률</th><th class="num">최저 가점</th><th class="num">평균</th>${my ? `<th class="num">내 점수 ${my.total}점</th>` : ""}</tr>` +
      rows.slice(0, 60).map(({ n, c, mn, t, rt }) => `<tr><td>${fmtDate(n.dates?.winner)}</td><td><span class="link" data-notice="${esc(n.id)}">${esc(n.name)}</span></td><td>${esc(n.ref?.name || n.sido)}</td>
        <td class="num">${t?.excl ? `${t.excl}㎡` : esc(String(c.type).trim())}</td><td class="num">${t?.price ? won(t.price) : "-"}</td><td class="num">${rt ? (rt.short ? `<span class="down">${rt.text}</span>` : rt.text) : "-"}</td>
        <td class="num"><b class="score-pill">${mn}</b></td><td class="num">${c.avg ?? "-"}</td>${my ? `<td class="num">${my.total >= mn ? `<span class="badge b-ok">가능</span>` : `<span class="note">${Math.ceil(mn - my.total)}점 부족</span>`}</td>` : ""}</tr>`).join("")
      : `<tr><td class="empty">아직 당첨 가점이 나온 공고가 없어요</td></tr>`;
  };

  drawCal(); drawDay(); drawMyScore(); drawNotices(); drawScores();
  const segClick = (id, fn) => { $(id).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $(id).querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); fn(b.dataset.v); }; };
  segClick("#aStatus", (v) => { st.status = v; drawNotices(); });
  segClick("#aSido", (v) => { st.sido = v; drawCal(); drawDay(); drawNotices(); drawScores(); });
  $("#aRem").onchange = (e) => { st.remndr = e.target.checked; drawCal(); drawDay(); drawNotices(); drawScores(); };
  const shift = (k) => { const [y, m] = st.month.split("-").map(Number); const dt = new Date(y, m - 1 + k, 1); st.month = ymd(dt).slice(0, 7); drawCal(); };
  $("#calPrev").onclick = () => shift(-1); $("#calNext").onclick = () => shift(1);
  $("#calToday").onclick = () => { st.month = today.slice(0, 7); st.day = today; drawCal(); drawDay(); };
  $("#cal").onclick = (e) => { const b = e.target.closest("[data-d]"); if (!b) return; st.day = b.dataset.d; if (st.day.slice(0, 7) !== st.month) st.month = st.day.slice(0, 7); drawCal(); drawDay(); };
  app.addEventListener("click", (e) => {
    const l = e.target.closest("[data-notice]"); if (!l) return;
    const n = all.find(x => x.id === l.dataset.notice); if (!n) return;
    const s = applyStatus(n, today), want = s === "soon" ? "open" : s;
    if (st.status !== want) { st.status = want; $("#aStatus").querySelectorAll("button").forEach(x => x.classList.toggle("on", x.dataset.v === want)); drawNotices(); }
    const el = document.getElementById(`n-${n.id}`); if (el) { el.open = true; el.scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
}

// ------------------------------------------------------------------ 화면: 단지 상세

async function renderComplex(app, sgg, cid) {
  app.innerHTML = `<section class="panel"><div class="empty">불러오는 중…</div></section>`;
  let c;
  try { c = (await load(`complex/${sgg}.json`))[cid]; } catch { c = null; }
  await loadCpi();
  if (!c) { app.innerHTML = `<section class="panel"><div class="empty">단지 정보를 찾지 못했어요</div></section>`; return; }
  const areas = Object.entries(c.areas).sort((a, b) => b[1].n - a[1].n);
  let sel = areas.length ? areas[0][0] : null, onlyArea = true, showN = 30;
  const meta = { cid, sgg, apt: c.apt, dong: c.dong };
  app.innerHTML = `
    <div class="row"><button class="btn" onclick="history.back()">← 뒤로</button></div>
    <section class="panel">
      <div class="row" style="margin-bottom:4px"><h2 style="margin:0">${esc(c.apt)}</h2>${starC(meta)}<span class="spacer"></span><a class="btn" id="toMoney" href="#/money/${esc(sgg)}">이 가격으로 자금 계산</a></div>
      <div class="note">${esc(regionName(sgg))} ${esc(c.dong)} ${esc(c.jibun)}${c.built ? ` · ${c.built}년 준공` : ""} · <span class="link" data-go="#/regions/${esc(sgg)}">${esc(regionName(sgg))} 시세 보기</span></div>
    </section>
    <section class="panel" id="cGeo"></section>
    <div class="row"><div class="seg" id="areaTabs" style="flex-wrap:wrap">${areas.map(([a, v]) => `<button class="tab${a === sel ? " on" : ""}" data-v="${a}">${a}㎡ (${pyeong(+a)}평) · ${v.n}건</button>`).join("")}</div></div>
    <section class="cards" id="cCards"></section>
    <section class="panel"><div class="row"><h2 style="margin:0">매매·전세 실거래</h2><span class="spacer"></span><div class="seg" id="dRange">${[[1, "1년"], [3, "3년"], [0, "전체"]].map(([v, l]) => `<button class="${v === 3 ? "on" : ""}" data-v="${v}">${l}</button>`).join("")}</div></div>
      <div class="legend"><span><i style="background:var(--series-1);height:8px;width:8px;border-radius:50%"></i>매매</span><span><i style="background:var(--series-2);height:8px;width:8px;border-radius:50%"></i>신고가</span><span><i style="background:var(--series-3);height:8px;width:8px;border-radius:50%"></i>전세</span><span><i style="background:var(--series-1)"></i>3개월 중위가 (통계값)</span><span><i style="background:var(--gapc);height:10px"></i>전세갭 (매매 − 전세)</span></div>
      <div id="dChart"></div><p class="note" id="dNote"></p></section>
    <section class="panel"><h2>월별 거래가</h2><div class="legend"><span><i style="background:var(--series-1)"></i>중위가</span>${CPI ? `<span><i style="background:var(--series-2)"></i>물가 반영 (지금 돈 가치)</span>` : ""}<span><i style="background:var(--band);height:10px"></i>그 달 최저~최고</span></div><div id="cChart"></div></section>
    <section class="panel"><div class="row"><h2 style="margin:0">최근 거래</h2><span class="spacer"></span><label class="note"><input type="checkbox" id="onlyArea" checked> 선택한 면적만</label></div>
      <div class="tbl-wrap"><table id="cTbl"></table></div><div id="cMore" style="text-align:center;margin-top:10px"></div></section>`;
  renderGeo($("#cGeo"), c, sgg);
  const draw = () => {
    const a = c.areas[sel];
    if (a) {
      const lastP = a.last[0], peak = a.peak[0];
      $("#toMoney").href = `#/money/${sgg}/${lastP}`;
      const tr = c.trades.filter(t => String(Math.round(t[1])) === sel && !t[6]).sort((x, y) => x[0].localeCompare(y[0]));
      const before = tr.filter(t => t[0] < a.last[1]).map(t => t[3]), prevTop = before.length ? Math.max(...before) : null;
      const since6 = ymd(new Date(new Date(LATEST.today + "T00:00:00") - 183 * 864e5));
      const p6 = tr.filter(t => t[0] >= since6).map(t => t[3]).sort((x, y) => x - y), med6 = p6.length ? p6[Math.floor(p6.length / 2)] : null;
      const r6 = (a.rents || []).filter(r => r[0] >= since6).map(r => r[1]).sort((x, y) => x - y), rmed = r6.length ? r6[Math.floor(r6.length / 2)] : null;
      $("#cCards").innerHTML = card("최근 거래가", won(lastP), `${a.last[1]} · ${a.last[2] ?? "-"}층`) +
        card("직전 최고", prevTop ? won(prevTop) : "-", prevTop ? `최근 거래 ${pctHtml((lastP / prevTop - 1) * 100)}` : "이전 거래 없음") +
        card("6개월 중위가", med6 ? won(med6) : "-", `${p6.length}건 · 통계값`) +
        card("전세가율", a.jr != null ? a.jr.toFixed(1) + "%" : "-", rmed ? `전세 중위 ${won(rmed)} · 갭 ${med6 ? won(Math.max(0, med6 - rmed)) : "-"}` : "최근 6개월 전세 거래 없음") +
        card("보관 기간 최고가", won(peak), `${a.peak[1]} · 최고 대비 ${(((lastP / peak) - 1) * 100).toFixed(1)}%`);
      let top = 0;
      const sale = tr.map(t => { const hi = top && t[3] > top; top = Math.max(top, t[3]); return [t[0], t[3], t[2], hi]; });
      const drawDeal = (yrs) => dealChart($("#dChart"), sale, (a.rents || []).map(r => [r[0], r[1], r[2]]), yrs);
      drawDeal(3);
      $("#dRange").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $("#dRange").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); drawDeal(+b.dataset.v); };
      $("#dNote").textContent = (a.rents || []).length ? "점 하나가 실제 거래 한 건이에요. 선은 3개월 이동 중위값(통계값)이고, 두 선 사이 칸이 전세갭이에요." : "이 면적의 전세 거래가 아직 없거나 전세 자료를 모으는 중이에요. 점 하나가 실제 매매 한 건이에요.";
      const first = a.series[0][0], months = [];
      for (let y = +first.slice(0, 4), m = +first.slice(4); ; m++) { if (m > 12) { y++; m = 1; } const ym = `${y}${String(m).padStart(2, "0")}`; months.push(ym); if (ym >= a.series[a.series.length - 1][0]) break; }
      const map = Object.fromEntries(a.series.map(s => [s[0], s]));
      lineChart($("#cChart"), {
        xs: months, label: "월별 중위 거래가", connectGaps: true, dots: months.length <= 24,
        series: [{ name: "중위가", color: SERIES[0], values: months.map(m => map[m]?.[1] ?? null) }].concat(CPI ? [{ name: "물가 반영", color: SERIES[1], values: months.map(m => real(m, map[m]?.[1] ?? null)) }] : []),
        band: { lo: months.map(m => map[m]?.[2] ?? null), hi: months.map(m => map[m]?.[3] ?? null) },
        yFmt: eokShort,
        tipRows: (i) => { const s = map[months[i]]; return s ? `<div>중위가 ${won(s[1])}</div>${CPI ? `<div>지금 돈 가치로 ${won(real(months[i], s[1]))}</div>` : ""}<div class="note">최저 ${won(s[2])} · 최고 ${won(s[3])} · ${s[4]}건</div>` : `<div class="note">거래 없음</div>`; },
      });
    }
    const allRows = c.trades.filter(t => !onlyArea || String(Math.round(t[1])) === sel), rows = allRows.slice(0, showN);
    $("#cMore").innerHTML = allRows.length > showN ? `<button class="btn" id="cMoreBtn">더 보기 (${showN} / ${allRows.length}건)</button>` : "";
    if ($("#cMoreBtn")) $("#cMoreBtn").onclick = () => { showN += 30; draw(); };
    $("#cTbl").innerHTML = rows.length ? `<tr><th>계약일</th><th class="num">전용(평)</th><th class="num">동</th><th class="num">층</th><th class="num">거래가</th><th>구분</th></tr>` +
      rows.map(t => `<tr><td>${t[0]}</td><td class="num">${t[1]}㎡ (${pyeong(t[1])})</td><td class="num">${esc(t[4])}</td><td class="num">${t[2] ?? ""}</td><td class="num"><b>${won(t[3])}</b>${t[6] ? `<span class="badge b-cancel">해제</span>` : ""}</td><td>${esc(t[5])}</td></tr>`).join("")
      : `<tr><td class="empty">거래가 없어요</td></tr>`;
  };
  draw();
  $("#areaTabs").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; sel = b.dataset.v; showN = 30; $("#areaTabs").querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x === b)); draw(); };
  $("#onlyArea").onchange = (e) => { onlyArea = e.target.checked; draw(); };
  window.onresize = () => { if (location.hash.startsWith("#/c/")) draw(); };
}

// ------------------------------------------------------------------ 라우터

// ------------------------------------------------------------------ 화면: 뉴스·정책
const newsState = { cat: "", kind: "", shown: 60 };
const CAT_ORDER = ["loan", "supply", "rent", "rebuild", "tax", "market"];
const relTime = (s) => {
  const d = new Date(s.replace(" ", "T") + ":00+09:00"), mins = (Date.now() - d) / 60000;
  if (mins < 60) return `${Math.max(1, Math.round(mins))}분 전`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)}시간 전`;
  return `${+s.slice(5, 7)}.${+s.slice(8, 10)}`;
};
const isFresh = (it, now) => (now - new Date(it.date.replace(" ", "T") + ":00+09:00")) < 24 * 3600e3;

function newsItem(it, N, now) {
  return `<div class="news-item">
    <span class="cat-chip c-${it.cat}">${esc(N.categories[it.cat] || "시장")}</span>
    <div class="news-main">
      <a href="${esc(it.link)}" target="_blank" rel="noopener">${esc(it.title)}</a>
      <div class="news-src">${it.kind === "gov" ? `<span class="gov">정부 발표</span> · ` : ""}${esc(it.source || "")} · ${relTime(it.date)}</div>
    </div></div>`;
}

function indicatorCards(N) {
  const I = N.indicators || {};
  const one = (id, label) => {
    const s = I[id]; if (!s || !s.points.length) return card(label, "-", "아직 받지 못했어요");
    const p = s.points, last = p[p.length - 1], prev = p.length > 1 ? p[p.length - 2] : null;
    const yearAgo = p.find(x => +x[0] === +last[0] - 100);
    const d = prev ? last[1] - prev[1] : null, dy = yearAgo ? last[1] - yearAgo[1] : null;
    const chg = (v, l) => v == null ? "" : `${l} ${Math.abs(v) < 0.005 ? "변동 없음" : `<span class="${v > 0 ? "up" : "down"}">${v > 0 ? "+" : ""}${v.toFixed(2)}%p</span>`}`;
    return card(label, last[1].toFixed(2) + "%", `${last[0].slice(0, 4)}년 ${+last[0].slice(4)}월 · ${[chg(d, "전월"), chg(dy, "1년 전보다")].filter(Boolean).join(" · ")}`);
  };
  const fx = I.usdkrw?.points;
  let fxCard = card("원/달러 환율", "-", "아직 받지 못했어요");
  if (fx?.length) {
    const l = fx.at(-1), p = fx.length > 1 ? fx.at(-2) : null, d = p ? l[1] - p[1] : null;
    fxCard = card("원/달러 환율", l[1].toLocaleString(undefined, { maximumFractionDigits: 1 }) + "원",
      `${+l[0].slice(4, 6)}.${+l[0].slice(6)} 매매기준율${d != null ? ` · 전일 ${d >= 0 ? `<span class="up">+${d.toFixed(1)}</span>` : `<span class="down">${d.toFixed(1)}</span>`}` : ""}`);
  }
  return one("base", "한국은행 기준금리") + one("mortgage", "주담대 금리 (은행 신규)") + fxCard;
}

async function renderNews(app) {
  const N = await load("news.json").catch(() => null);
  if (!N) { app.innerHTML = `<section class="panel"><div class="empty">아직 뉴스를 받지 못했어요. 다음 자동 실행 뒤에 보여요.</div></section>`; return; }
  const now = new Date(), weekAgo = ymd(new Date(now - 7 * 864e5));
  const week = N.items.filter(i => i.date.slice(0, 10) >= weekAgo);
  const gov = N.items.filter(i => i.kind === "gov").slice(0, 8);
  const counts = Object.fromEntries(CAT_ORDER.map(c => [c, week.filter(i => i.cat === c).length]));
  const maxC = Math.max(1, ...Object.values(counts));
  const I = N.indicators || {};
  const hasRates = I.base?.points?.length || I.mortgage?.points?.length;

  app.innerHTML = `
    <section class="cards">
      ${indicatorCards(N)}
      ${card("이번 주 정책 발표", week.filter(i => i.kind === "gov").length + "건", "국토부 보도자료·정책브리핑")}
      ${card("최근 24시간 소식", N.items.filter(i => isFresh(i, now)).length + "건", `${N.updatedAt} 수집 기준`)}
    </section>
    <div class="news-top">
      <section class="panel">
        <h2>금리 추이 <span class="tag">통계값</span></h2>
        <div id="rateChart"></div>
        <p class="note">월평균 기준. 주담대 금리는 예금은행이 그 달 새로 내준 주택담보대출의 가중평균이에요. 출처: 한국은행 경제통계시스템(ECOS)${N.ecosSample ? " · 체험용 키라 최근 몇 달만 보여요" : ""}</p>
      </section>
      <section class="panel">
        <h2>이번 주 많이 나온 주제</h2>
        <div class="bars">${CAT_ORDER.map(c => `<div class="bar-row link" data-cat="${c}"><span>${esc(N.categories[c])}</span><div><div class="bar" style="width:${counts[c] / maxC * 100}%"></div></div><span class="num">${counts[c]}건</span></div>`).join("")}</div>
        <p class="note">최근 7일 기사·보도자료 제목을 주제어로 나눈 개수예요. 누르면 그 주제만 보여요.</p>
      </section>
    </div>
    <section class="panel">
      <h2>최근 정부 발표</h2>
      ${gov.length ? gov.map(it => newsItem(it, N, now)).join("") : `<div class="empty">최근 30일 안에 관련 보도자료가 없어요</div>`}
    </section>
    <section class="panel">
      <h2>뉴스·정책 모아보기</h2>
      <div class="row">
        <div class="seg" id="catTabs">${["", ...CAT_ORDER].map(c => `<button class="tab${c === newsState.cat ? " on" : ""}" data-v="${c}">${c ? esc(N.categories[c]) : "전체"}</button>`).join("")}</div>
        <div class="seg" id="kindTabs">${[["", "모두"], ["gov", "정부 발표"], ["news", "언론 기사"]].map(([v, l]) => `<button class="tab${v === newsState.kind ? " on" : ""}" data-v="${v}">${l}</button>`).join("")}</div>
      </div>
      <div id="newsList"></div>
      <button class="btn" id="newsMore" hidden style="margin-top:12px">더 보기</button>
      <p class="note">제목과 링크만 모아요. 기사 내용은 각 언론사·정책브리핑 원문에서 확인하세요. 매일 아침 알림으로 오는 부동산 브리핑은 이 목록을 사람이 읽듯 요약한 것이고, 여기는 원문 목록이에요.<br>
      출처: 정책브리핑(korea.kr) 부처별 보도자료, Google 뉴스 검색 · ${N.updatedAt} 수집 (하루 두 번: 오전 6시 30분, 오후 6시)</p>
    </section>`;

  if (hasRates) {
    const yms = [...new Set([...(I.base?.points || []), ...(I.mortgage?.points || [])].map(p => p[0]))].sort();
    const val = (id) => { const m = Object.fromEntries(I[id]?.points || []); return yms.map(ym => m[ym] ?? null); };
    const series = [["base", "기준금리", SERIES[0]], ["mortgage", "주담대", SERIES[1]]].filter(([id]) => I[id]).map(([id, name, color]) => ({ name, color, values: val(id) }));
    lineChart($("#rateChart"), { xs: yms, series, height: 220, connectGaps: true, label: "금리 추이",
      yFmt: (v) => v.toFixed(1) + "%", tipRows: (i) => series.map(s => s.values[i] == null ? "" : `<div><span class="k" style="background:${s.color}"></span>${s.name} ${s.values[i].toFixed(2)}%</div>`).join("") });
  } else $("#rateChart").innerHTML = `<div class="empty">금리 자료를 아직 받지 못했어요</div>`;

  const draw = () => {
    const list = N.items.filter(i => (!newsState.cat || i.cat === newsState.cat) && (!newsState.kind || i.kind === newsState.kind));
    let html = "", day = "";
    for (const it of list.slice(0, newsState.shown)) {
      const d = it.date.slice(0, 10);
      if (d !== day) { day = d; const dt = new Date(d + "T00:00:00"); html += `<div class="news-day">${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일 ${"일월화수목금토"[dt.getDay()]}요일</div>`; }
      html += newsItem(it, N, now);
    }
    $("#newsList").innerHTML = html || `<div class="empty">해당하는 소식이 없어요</div>`;
    $("#newsMore").hidden = list.length <= newsState.shown;
  };
  draw();
  const segSel = (id, key) => { $(id).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; newsState[key] = b.dataset.v; newsState.shown = 60; $(id).querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x === b)); draw(); }; };
  segSel("#catTabs", "cat"); segSel("#kindTabs", "kind");
  $("#newsMore").onclick = () => { newsState.shown += 60; draw(); };
  app.querySelectorAll("[data-cat]").forEach(el => el.onclick = () => {
    newsState.cat = el.dataset.cat; newsState.shown = 60;
    $("#catTabs").querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x.dataset.v === newsState.cat));
    draw(); $("#catTabs").scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

async function renderNewsBrief(el) { // 홈 화면 위쪽에 정책 발표 몇 개
  const N = await load("news.json").catch(() => null);
  if (!N) return;
  const now = new Date(), gov = N.items.filter(i => i.kind === "gov").slice(0, 3);
  const I = N.indicators || {}, last = (id) => I[id]?.points?.at(-1);
  const rates = [["base", "기준금리"], ["mortgage", "주담대"]].filter(([id]) => last(id)).map(([id, l]) => `${l} <b>${last(id)[1].toFixed(2)}%</b>`).concat(last("usdkrw") ? [`환율 <b>${Math.round(last("usdkrw")[1]).toLocaleString()}원</b>`] : []).join(" · ");
  if (!gov.length && !rates) return;
  el.innerHTML = `<section class="panel"><div class="row" style="margin-bottom:6px"><h2 style="margin:0">최근 정책·금리</h2><span class="spacer"></span>${rates ? `<span class="note">${rates} (${last("base")?.[0].slice(0, 4)}.${last("base")?.[0].slice(4)})</span>` : ""}<a class="btn" href="#/news">뉴스·정책 더 보기</a></div>
    ${gov.map(it => newsItem(it, N, now)).join("")}</section>`;
}

// ------------------------------------------------------------------ 화면: 자금·대출 계산기
// 규칙은 2026-12-19 기준으로 정리했어요. 바뀌면 이 블록만 고치면 돼요.
const RULES_AS_OF = "2026-12-19";
const REG_GG = new Set(["41290", "41210", "41131", "41133", "41135", "41111", "41115", "41117", "41173", "41465", "41430", "41450", // 10·15 대책 12곳
  "41463", "41597", "41310"]); // 2026-07-01 추가: 용인 기흥, 화성 동탄, 구리
const REGULATED = { has: (c) => String(c).startsWith("11") || REG_GG.has(String(c)) }; // 서울 전역 + 경기 15곳
const HOLD = { none: "무주택", first: "무주택 · 생애최초", one: "1주택 (기존 집 처분 조건)", multi: "2주택 이상" };

function loanRules(price, sgg, hold, income, regulatedOverride) {
  const reg = regulatedOverride ?? REGULATED.has(sgg);
  const capital = true; // 이 대시보드는 수도권만 다뤄요
  let ltv, why;
  if (hold === "multi") { ltv = 0; why = "수도권·규제지역에서 2주택 이상이 집을 더 사는 주담대는 막혀 있어요"; }
  else if (hold === "first") { ltv = 70; why = "생애최초는 지역과 관계없이 LTV 70%"; }
  else if (reg && income <= 9000 && price <= 80000 && hold === "none") { ltv = 60; why = "규제지역 서민·실수요자(부부합산 9천만원 이하, 8억 이하 주택)는 60%"; }
  else if (reg) { ltv = 40; why = "규제지역 LTV 40%"; }
  else { ltv = 70; why = "비규제 지역 LTV 70%"; }
  let cap = Infinity, capWhy = "";
  if (capital) { cap = 60000; capWhy = "수도권·규제지역 주담대는 최대 6억"; }
  if (reg && price > 250000) { cap = 20000; capWhy = "규제지역 25억 초과 주택은 최대 2억"; }
  else if (reg && price > 150000) { cap = 40000; capWhy = "규제지역 15억 초과 주택은 최대 4억"; }
  return { reg, ltv, why, cap, capWhy };
}
const payment = (loan, ratePct, years) => { // 원리금균등 월 상환액 (만원)
  const r = ratePct / 100 / 12, n = years * 12;
  return r === 0 ? loan / n : loan * r / (1 - Math.pow(1 + r, -n));
};
const loanFromPayment = (pay, ratePct, years) => { const r = ratePct / 100 / 12, n = years * 12; return r === 0 ? pay * n : pay * (1 - Math.pow(1 + r, -n)) / r; };

function acqTax(price, big, first) { // 1주택 취득 기준 (만원)
  const eok = price / 10000;
  let rate = eok <= 6 ? 1 : eok <= 9 ? eok * 2 / 3 - 3 : 3;
  rate = Math.round(rate * 100) / 100;
  const tax = price * rate / 100, edu = tax * 0.1, rural = big ? price * 0.002 : 0;
  const relief = first && price <= 120000 ? Math.min(200, tax) : 0;
  return { rate, tax, edu, rural, relief, total: tax + edu + rural - relief };
}
function brokerFee(price) { // 매매 중개보수 상한 (만원, 부가세 별도)
  if (price < 5000) return Math.min(price * 0.006, 25);
  if (price < 20000) return Math.min(price * 0.005, 80);
  if (price < 90000) return price * 0.004;
  if (price < 120000) return price * 0.005;
  if (price < 150000) return price * 0.006;
  return price * 0.007;
}

function moneyCalc(p) {
  const L = loanRules(p.price, p.sgg, p.hold, p.income);
  const byLtv = p.price * L.ltv / 100;
  const dsrRate = p.rate + p.stress;
  const room = Math.max(0, p.income * p.dsr / 100 - p.debt) / 12; // 월 원리금 여유
  const byDsr = loanFromPayment(room, dsrRate, p.years);
  const loan = Math.max(0, Math.floor(Math.min(byLtv, L.cap, byDsr, p.want ?? Infinity)));
  const bind = loan === 0 ? "ltv" : [["ltv", byLtv], ["cap", L.cap], ["dsr", byDsr]].sort((a, b) => a[1] - b[1])[0][0];
  const tax = acqTax(p.price, p.big, p.hold === "first");
  const fee = brokerFee(p.price) * 1.1;
  const cost = tax.total + fee + p.etc;
  const need = p.price - loan + cost;
  return { L, byLtv, byDsr, loan, bind, tax, fee, cost, need, short: need - p.cash, monthly: payment(loan, p.rate, p.years) };
}
function maxPrice(p) { // 가진 현금으로 살 수 있는 가장 비싼 집 (만원)
  let lo = 0, hi = 400000;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (moneyCalc({ ...p, price: mid }).short <= 0) lo = mid; else hi = mid; }
  return Math.floor(lo / 100) * 100;
}

const Money = {
  get() { try { return JSON.parse(localStorage.getItem("money-v1")) || {}; } catch { return {}; } },
  save(v) { localStorage.setItem("money-v1", JSON.stringify(v)); },
};

async function renderMoney(app, sggArg, priceArg) {
  const N = await load("news.json").catch(() => null);
  const mort = N?.indicators?.mortgage?.points?.at(-1);
  const saved = Money.get();
  const st = Object.assign({ price: 90000, sgg: "", hold: "none", income: 8000, debt: 0, cash: 30000, rate: mort ? mort[1] : 4.5,
    years: 30, stress: 3.0, dsr: 40, big: false, etc: 300 }, saved);
  if (sggArg) st.sgg = sggArg;
  if (priceArg) st.price = +priceArg;
  const regionOpts = ["서울", "경기", "인천"].map(s => `<optgroup label="${s}">` + Object.entries(LATEST.regionNames)
    .filter(([c]) => sidoOf(c) === s && !["28110", "28140", "28260", "41190", "41590"].includes(c))
    .sort((a, b) => a[1].localeCompare(b[1], "ko")).map(([c, n]) => `<option value="${c}">${esc(n)}${REGULATED.has(c) ? " · 규제" : ""}</option>`).join("") + `</optgroup>`).join("");
  const num = (id, label, val, unit, hint, step = 1) => `<label class="f"><span>${label}</span><span class="inp"><input type="number" id="${id}" value="${val}" step="${step}" min="0"><em>${unit}</em></span>${hint ? `<small>${hint}</small>` : ""}</label>`;
  app.innerHTML = `
    <div class="money">
      <section class="panel">
        <h2>살 집</h2>
        <div class="form">
          ${num("mPrice", "집값", st.price, "만원", `<span id="mPriceTxt"></span>`, 1000)}
          <label class="f"><span>지역</span><select id="mSgg"><option value="">지역 고르기</option>${regionOpts}</select><small id="mRegTxt"></small></label>
          <label class="f chk"><input type="checkbox" id="mBig"${st.big ? " checked" : ""}> 전용 85㎡ 초과 (농어촌특별세 0.2%)</label>
        </div>
        <h2 style="margin-top:20px">내 상황</h2>
        <div class="form">
          <label class="f"><span>집 보유</span><select id="mHold">${Object.entries(HOLD).map(([k, v]) => `<option value="${k}"${k === st.hold ? " selected" : ""}>${v}</option>`).join("")}</select></label>
          ${num("mCash", "지금 쓸 수 있는 현금", st.cash, "만원", "예금·전세보증금 돌려받을 돈 등", 500)}
          ${num("mIncome", "부부 합산 연소득", st.income, "만원", "세전", 100)}
          ${num("mDebt", "다른 대출 1년 원리금", st.debt, "만원", "신용대출·자동차 할부 등, 없으면 0", 100)}
        </div>
        <h2 style="margin-top:20px">대출 조건</h2>
        <div class="form">
          ${num("mRate", "주담대 금리", st.rate, "%", mort ? `최근 은행 평균 ${mort[1]}% (${mort[0].slice(0, 4)}.${mort[0].slice(4)}, 한국은행)` : "", 0.05)}
          ${num("mYears", "만기", st.years, "년", "수도권은 최대 30년", 1)}
          ${num("mStress", "스트레스 금리", st.stress, "%p", "DSR 계산 때만 더하는 금리. 수도권 변동금리 3.0%p, 고정 기간이 길면 줄어요", 0.1)}
          ${num("mEtc", "기타 비용", st.etc, "만원", "법무사·등기·이사 등 대략", 50)}
        </div>
      </section>
      <div>
        <section class="panel" id="mResult"></section>
        <section class="panel" id="mTable"></section>
      </div>
    </div>
    <p class="note">${RULES_AS_OF} 기준 규칙으로 계산한 <b>대략적인 값</b>이에요: 규제지역은 서울 전역과 경기 15곳(과천·광명·성남 분당·수정·중원·수원 장안·팔달·영통·안양 동안·용인 수지·기흥·의왕·하남·구리·화성 동탄), 수도권 주담대 최대 6억(규제지역 15억 초과 4억, 25억 초과 2억), 은행 DSR 40%. 취득세는 1주택 취득 기준, 중개보수는 법정 상한에 부가세 10%를 더했어요. 디딤돌·보금자리 같은 정책대출과 은행별 심사는 반영하지 않았어요. 실제 한도는 은행 상담으로 확인하세요.</p>`;
  $("#mSgg").value = st.sgg;
  const read = () => {
    const v = (id) => +$(id).value || 0;
    Object.assign(st, { price: v("#mPrice"), sgg: $("#mSgg").value, hold: $("#mHold").value, income: v("#mIncome"), debt: v("#mDebt"),
      cash: v("#mCash"), rate: v("#mRate"), years: Math.min(50, Math.max(1, v("#mYears"))), stress: v("#mStress"), big: $("#mBig").checked, etc: v("#mEtc") });
    Money.save(st);
  };
  const draw = () => {
    read();
    $("#mPriceTxt").textContent = st.price ? won(st.price) : "";
    const R = moneyCalc(st), L = R.L;
    $("#mRegTxt").textContent = st.sgg ? (L.reg ? "규제지역 (투기과열지구·조정대상지역)" : "비규제 지역") : "지역을 고르면 규제 여부가 반영돼요";
    const lim = [["ltv", `집값의 ${L.ltv}% (LTV)`, R.byLtv, L.why], ["cap", "대출 최대 금액", L.cap, L.capWhy], ["dsr", `소득 기준 (DSR ${st.dsr}%)`, R.byDsr, `금리 ${st.rate}% + 스트레스 ${st.stress}%p로 계산`]];
    const maxL = Math.max(...lim.map(x => Number.isFinite(x[2]) ? x[2] : 0), 1);
    const ok = R.short <= 0;
    $("#mResult").innerHTML = `
      <h2>결과</h2>
      <div class="big-row">
        <div><div class="label">대출 가능액 (대략)</div><div class="score-big">${won(R.loan)}</div><div class="note">월 상환 약 ${won(Math.round(R.monthly))} (원리금균등 ${st.years}년)</div></div>
        <div><div class="label">필요한 내 현금</div><div class="score-big">${won(Math.round(R.need))}</div><div class="note">집값 − 대출 + 세금·비용</div></div>
        <div><div class="label">${ok ? "남는 돈" : "부족한 돈"}</div><div class="score-big ${ok ? "ok" : "up"}">${won(Math.abs(Math.round(R.short)))}</div><div class="note">지금 현금 ${won(st.cash)} 기준</div></div>
      </div>
      <h3 style="margin-top:18px">대출 한도는 셋 중 가장 작은 값으로 정해져요</h3>
      <div class="lims">${lim.map(([k, l, v, why]) => `<div class="lim${k === R.bind ? " bind" : ""}"><span>${l}${k === R.bind ? ` <b class="badge b-high">이게 한도를 정해요</b>` : ""}</span><div class="lbar"><div style="width:${Number.isFinite(v) ? Math.max(1, v / maxL * 100) : 100}%"></div></div><span class="num">${Number.isFinite(v) ? won(Math.floor(v)) : "제한 없음"}</span><small>${esc(why || "")}</small></div>`).join("")}</div>
      <h3 style="margin-top:18px">세금·비용</h3>
      <table class="mini"><tbody>
        <tr><td>취득세 ${R.tax.rate}%</td><td class="num">${won(Math.round(R.tax.tax))}</td></tr>
        <tr><td>지방교육세${st.big ? " · 농어촌특별세" : ""}</td><td class="num">${won(Math.round(R.tax.edu + R.tax.rural))}</td></tr>
        ${R.tax.relief ? `<tr><td>생애최초 감면 (조건 충족 시)</td><td class="num">−${won(Math.round(R.tax.relief))}</td></tr>` : ""}
        <tr><td>중개보수 상한 (부가세 포함)</td><td class="num">${won(Math.round(R.fee))}</td></tr>
        <tr><td>기타 비용</td><td class="num">${won(st.etc)}</td></tr>
        <tr class="sum"><td>합계</td><td class="num">${won(Math.round(R.cost))}</td></tr>
      </tbody></table>
      <div class="callout">지금 현금으로 이 지역에서 살 수 있는 집값은 최대 <b>${won(maxPrice(st))}</b> 정도예요.</div>`;
    const prices = [50000, 70000, 90000, 120000, 150000, 200000];
    $("#mTable").innerHTML = `<h2>집값별로 보면</h2><div class="tbl-wrap"><table><thead><tr><th>집값</th><th class="num">대출</th><th class="num">필요한 현금</th><th class="num">월 상환</th><th></th></tr></thead><tbody>${prices.map(pr => {
      const r = moneyCalc({ ...st, price: pr });
      return `<tr><td>${won(pr)}</td><td class="num">${won(r.loan)}</td><td class="num">${won(Math.round(r.need))}</td><td class="num">${won(Math.round(r.monthly))}</td><td>${r.short <= 0 ? `<span class="badge b-ok">가능</span>` : `<span class="badge b-no">${won(Math.round(r.short))} 부족</span>`}</td></tr>`;
    }).join("")}</tbody></table></div><p class="note">지금 고른 지역·조건 그대로 집값만 바꿔 계산했어요.</p>`;
  };
  draw();
  app.querySelectorAll("input, select").forEach(el => el.addEventListener("input", draw));
}

// ------------------------------------------------------------------ 홈: 시도별 월간 가격 변동 (실거래 지수)
async function renderIndexPanel(el) {
  const reg = await load("regions.json").catch(() => null);
  const I = reg?.idx;
  if (!I || !I["수도권"]) { el.remove(); return; }
  const keys = ["수도권", "서울", "경기", "인천"].filter(k => I[k]);
  const allYm = [...new Set(keys.flatMap(k => I[k].map(x => x[0])))].sort();
  const recent = allYm.slice(-7);
  const chg = (k, ym) => { const s = I[k], i = s.findIndex(x => x[0] === ym); return i > 0 ? (s[i][1] / s[i - 1][1] - 1) * 100 : null; };
  const cls = (v) => v == null ? "" : v <= -1 ? "d-n3" : v <= -0.5 ? "d-n2" : v < -0.1 ? "d-n1" : v < 0.1 ? "d-0" : v < 0.5 ? "d-p1" : v < 1 ? "d-p2" : "d-p3";
  el.innerHTML = `<div class="row" style="margin-bottom:8px"><h2 style="margin:0">시도별 월간 가격 변동 <span class="tag">통계값</span></h2><span class="spacer"></span>
      <div class="seg" id="idxRange">${[[24, "2년"], [60, "5년"]].map(([v, l]) => `<button class="tab${v === 60 ? " on" : ""}" data-v="${v}">${l}</button>`).join("")}</div></div>
    <div class="idx-grid">
      <div id="idxChart"></div>
      <div class="tbl-wrap"><table class="idx-tbl"><thead><tr><th></th>${recent.slice(1).map(ym => `<th class="num">${ymLabel(ym)}</th>`).join("")}</tr></thead>
      <tbody>${keys.map(k => `<tr><td>${k}</td>${recent.slice(1).map(ym => { const v = chg(k, ym); return `<td class="num ${cls(v)}">${v == null ? "-" : (v >= 0 ? "+" : "") + v.toFixed(1) + "%"}</td>`; }).join("")}</tr>`).join("")}</tbody></table>
      <p class="note">전월 대비 변동률. 마지막 달은 신고가 덜 들어와서 바뀔 수 있어요.</p></div>
    </div>
    <p class="note">실거래 가격지수: 같은 단지·같은 면적이 이번 달과 전달에 모두 거래된 경우만 짝지어 가격 변화의 중앙값을 이어 붙였어요(첫 달 = 100). 이 대시보드가 국토부 실거래가로 직접 계산한 값이라 한국부동산원 공식 지수와는 다를 수 있어요.</p>`;
  const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--cmp-1)"];
  const draw = (n) => {
    const xs = allYm.slice(-n);
    const series = keys.map((k, i) => { const m = Object.fromEntries(I[k].map(x => [x[0], x[1]])); const base = m[xs.find(y => m[y] != null)]; return { name: k, color: COLORS[i], values: xs.map(y => m[y] != null ? m[y] / base * 100 : null) }; });
    lineChart($("#idxChart"), { xs, series, height: 220, connectGaps: true, label: "시도별 실거래 지수", yFmt: (v) => v.toFixed(0),
      tipRows: (i) => series.map(s => s.values[i] == null ? "" : `<div><span class="k" style="background:${s.color}"></span>${s.name} ${s.values[i].toFixed(1)}</div>`).join("") });
  };
  draw(60);
  $("#idxRange").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $("#idxRange").querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x === b)); draw(+b.dataset.v); };
}

// ------------------------------------------------------------------ 화면: 랭킹·주요 거래
const topState = { days: 30, sido: "" };
async function renderTop(app) {
  const st = topState;
  app.innerHTML = `
    <div class="row">
      <div class="seg" id="tDays">${[[7, "최근 7일"], [30, "최근 30일"], [90, "최근 3개월"]].map(([v, l]) => `<button class="tab${v === st.days ? " on" : ""}" data-v="${v}">${l}</button>`).join("")}</div>
      <div class="seg" id="tSido">${["", "서울", "경기", "인천"].map(v => `<button class="tab${v === st.sido ? " on" : ""}" data-v="${v}">${v || "수도권"}</button>`).join("")}</div>
    </div>
    <div class="top-grid" id="tops"></div>
    <p class="note">계약일 기준, 해제된 거래는 빼요. 최고가 대비는 같은 단지·같은 면적의 최근 ${LATEST.historyMonths}개월 최고 거래와 비교해요. 한 건의 거래라 층·향·수리 상태에 따라 차이가 클 수 있어요.</p>`;
  const draw = () => {
    const since = ymd(new Date(Date.now() - st.days * 864e5));
    const T = TRADES.filter(t => !t.cancel && t.date >= since && (!st.sido || sidoOf(t.sgg) === st.sido));
    const line = (t, right) => `<tr><td>${cLink(t.sgg, t.cid, t.apt)}<div class="note">${esc(regionName(t.sgg))} ${esc(t.dong)} · ${t.area}㎡ · ${t.floor ?? "-"}층 · ${t.date.slice(5)}</div></td><td class="num">${right}</td></tr>`;
    const box = (title, rows, hint) => `<section class="panel"><h2>${title}</h2>${hint ? `<p class="note" style="margin-top:-8px">${hint}</p>` : ""}<table class="top-tbl"><tbody>${rows || `<tr><td class="empty">해당 거래가 없어요</td></tr>`}</tbody></table></section>`;
    const top = [...T].sort((a, b) => b.price - a.price).slice(0, 15);
    const highs = T.filter(t => t.newHigh).sort((a, b) => b.date.localeCompare(a.date) || b.price - a.price).slice(0, 15);
    const drops = T.filter(t => t.peak && t.peak > t.price).map(t => ({ t, d: (t.price / t.peak - 1) * 100 })).sort((a, b) => a.d - b.d).slice(0, 15);
    const per = {};
    for (const t of T) { const k = t.cid; (per[k] ||= { t, n: 0, ps: [] }).n++; per[k].ps.push(t.price); }
    const busy = Object.values(per).sort((a, b) => b.n - a.n).slice(0, 15);
    const pp = [...T].map(t => ({ t, v: t.price / (t.area / 3.3058) })).sort((a, b) => b.v - a.v).slice(0, 15);
    $("#tops").innerHTML =
      box("가장 비싼 거래", top.map(t => line(t, `<b>${won(t.price)}</b>`)).join("")) +
      box("신고가 거래", highs.map(t => line(t, `<b>${won(t.price)}</b>${t.prevMax ? `<div class="note">이전 ${won(t.prevMax)} ${pctHtml((t.price / t.prevMax - 1) * 100)}</div>` : ""}`)).join(""), "같은 단지·면적에서 이전 최고가를 넘은 거래") +
      box("최고가 대비 많이 떨어진 거래", drops.map(({ t, d }) => line(t, `<b>${won(t.price)}</b><div class="note">최고 ${won(t.peak)} ${pctHtml(d)}</div>`)).join("")) +
      box("거래가 많은 단지", busy.map(({ t, n, ps }) => `<tr><td>${cLink(t.sgg, t.cid, t.apt)}<div class="note">${esc(regionName(t.sgg))} ${esc(t.dong)}</div></td><td class="num"><b>${n}건</b><div class="note">중위 ${won(ps.sort((a, b) => a - b)[Math.floor(ps.length / 2)])}</div></td></tr>`).join("")) +
      box("평당가 높은 거래", pp.map(({ t, v }) => line(t, `<b>${won(v)}</b><div class="note">/평 · ${won(t.price)}</div>`)).join(""));
  };
  draw();
  const seg2 = (id, key, num) => { $(id).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st[key] = num ? +b.dataset.v : b.dataset.v; $(id).querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x === b)); draw(); }; };
  seg2("#tDays", "days", true); seg2("#tSido", "sido", false);
}

// ------------------------------------------------------------------ 화면: 기준·계산 방식 안내
function renderGuide(app) {
  const item = (t, d) => `<div class="guide-item"><h3>${t}</h3><p>${d}</p></div>`;
  app.innerHTML = `
    <section class="panel callout-warn">이 대시보드는 공공데이터를 정리해 보여주는 참고 자료예요. <b>투자나 계약 판단의 근거로 쓰지 마시고</b>, 실제 거래 전에는 국토부 실거래가 공개시스템, 청약홈 공고문, 은행 상담으로 꼭 확인하세요.</section>
    <section class="panel"><h2>거래 기준</h2>
      ${item("계약일과 신고일", "실거래 신고는 계약 후 30일 안에 해요. 그래서 이 대시보드는 <b>계약일</b> 기준으로 거래를 묶고, 매일 새로 올라온 거래는 <b>처음 본 날</b>(신고가 공개된 날에 가까움)로 따로 표시해요. 최근 한두 달 거래량은 신고가 늦게 들어와 나중에 늘어나요.")}
      ${item("신고가", "같은 단지·같은 전용면적(소수점 반올림)에서 이 대시보드가 보관한 기간(최근 60개월) 안의 이전 최고 거래가보다 높게 계약된 거래예요. 보관 기간 밖의 더 오래된 최고가는 비교하지 않아요.")}
      ${item("최고가 대비 하락률", "같은 단지·같은 면적의 보관 기간 최고 거래가와 최근 3개월 거래 중위가(순위 화면) 또는 그 거래가(주요 거래 화면)를 비교한 값이에요. 층·동·수리 상태 차이를 따로 보정하지 않아요.")}
      ${item("해제", "계약이 취소되어 국토부에 해제 신고된 거래예요. 해제된 거래는 중위가·신고가·지수 계산에서 모두 빼요. 해제일은 해제 신고된 날짜예요.")}
      ${item("직거래·중개거래", "국토부 자료의 거래 유형을 그대로 보여줘요. 직거래는 시세보다 낮은 가족 간 거래가 섞여 있을 수 있어요.")}
    </section>
    <section class="panel"><h2>통계값 계산</h2>
      ${item("중위가·중위 평당가", "그 달 거래를 가격순으로 줄 세웠을 때 가운데 값이에요. 평당가는 전용면적 3.3058㎡를 1평으로 계산해요. 거래가 3건 미만인 달은 비워 둬요.")}
      ${item("가격 1년 변화", "최근 3개월 거래의 중위 평당가를 1년 전 같은 3개월과 비교해요. 비교할 거래가 10건 미만이면 표시하지 않아요.")}
      ${item("거래량 변화", "이번 달은 신고가 덜 들어와서 빼고, 직전 3개월 거래 수를 1년 전 같은 3개월과 비교해요.")}
      ${item("실거래 가격지수", "같은 단지·같은 면적이 이번 달과 비교 달에 모두 거래된 경우만 짝지어, 가격 비율의 중앙값으로 지수를 이어 붙여요(첫 달 = 100). 한국부동산원 공식 지수가 아니에요.")}
      ${item("물가 반영 가격", "한국은행 소비자물가지수로 예전 가격을 최근 달의 돈 가치로 바꾼 값이에요. 예: 5년 전 10억에 물가가 15% 올랐다면 지금 돈으로 11억 5천만 원이에요.")}
      ${item("신축 시세 대비 (청약)", "분양가 평당가를 같은 시군구의 준공 5년 이내 아파트 최근 3개월 중위 평당가와 비교해요. 입지·브랜드·면적 차이는 반영하지 않아요.")}
    </section>
    <section class="panel"><h2>계산기</h2>
      ${item("자금·대출 계산기", "LTV, 대출 최대 금액, DSR(스트레스 금리 포함) 중 가장 작은 값을 대출 한도로 보고, 취득세(1주택 기준)·중개보수 상한·기타 비용을 더해 필요한 현금을 계산해요. 정책대출과 은행별 심사는 반영하지 않아요.")}
      ${item("청약 가점", "무주택 기간(32점), 부양가족(35점), 통장 가입 기간(17점)을 주택공급규칙 표대로 계산해요. 배우자 통장은 50%를 최대 3점까지 더해요. 실제 자격은 청약홈에서 확인하세요.")}
      ${item("월세 갱신", "계약갱신청구권으로 갱신할 때 올릴 수 있는 한도는 5%예요. 보증금과 월세를 함께 비교할 때는 전월세 전환율(기준금리 + 2%p, 최대 10%)로 환산해요. 지자체 조례로 상한이 더 낮을 수 있어요.")}
    </section>
    <section class="panel"><h2>출처</h2><p class="note" style="font-size:13px">국토교통부 아파트 매매 실거래가(공공데이터포털) · 한국부동산원 청약홈 분양정보·경쟁률(공공데이터포털) · 한국은행 경제통계시스템(기준금리, 주담대 금리, 원/달러 환율, 소비자물가지수) · 국토교통부·정책브리핑 보도자료 · Google 뉴스 검색 결과(제목·링크) · 지도 경계: 통계청 SGIS(공공누리 제1유형), vuski/admdongkor(CC BY 4.0)</p></section>`;
}

// ------------------------------------------------------------------ 화면: 월세 갱신 계산기
async function renderRent(app) {
  const N = await load("news.json").catch(() => null);
  const base = N?.indicators?.base?.points?.at(-1);
  const saved = (() => { try { return JSON.parse(localStorage.getItem("rent-v1")) || {}; } catch { return {}; } })();
  const st = Object.assign({ dep: 10000, rent: 100, conv: Math.min(10, (base ? base[1] : 2.5) + 2), newDep: 5000 }, saved);
  const num = (id, label, val, unit, hint, step = 1) => `<label class="f"><span>${label}</span><span class="inp"><input type="number" id="${id}" value="${val}" step="${step}" min="0"><em>${unit}</em></span>${hint ? `<small>${hint}</small>` : ""}</label>`;
  app.innerHTML = `
    <div class="money">
      <section class="panel"><h2>지금 계약</h2><div class="form">
        ${num("rDep", "보증금", st.dep, "만원", "", 500)}
        ${num("rRent", "월세", st.rent, "만원", "전세면 0", 5)}
        ${num("rConv", "전월세 전환율", st.conv, "%", base ? `기준금리 ${base[1]}% + 2%p (법정 상한, 최대 10%)` : "기준금리 + 2%p", 0.1)}
        ${num("rNewDep", "갱신 때 바꾸고 싶은 보증금", st.newDep, "만원", "보증금을 이만큼으로 바꾸면 월세는 얼마까지?", 500)}
      </div></section>
      <section class="panel" id="rRes"></section>
    </div>
    <p class="note">계약갱신청구권을 써서 갱신하거나 계약 기간 중 증액을 요구할 때 적용되는 5% 상한 기준이에요(주택임대차보호법). 새로 계약하는 경우엔 상한이 없고, 지자체 조례로 상한이 5%보다 낮을 수 있어요. 보증금과 월세를 함께 바꿀 때는 전월세 전환율로 환산해 비교해요.</p>`;
  const draw = () => {
    const v = (id) => +$(id).value || 0;
    Object.assign(st, { dep: v("#rDep"), rent: v("#rRent"), conv: v("#rConv"), newDep: v("#rNewDep") });
    localStorage.setItem("rent-v1", JSON.stringify(st));
    const c = Math.max(0.1, st.conv) / 100;
    const total = st.dep + st.rent * 12 / c, max = total * 1.05;
    const rentKeep = st.rent * 1.05 + st.dep * 0.05 * c / 12;  // 보증금 그대로 둘 때 최대 월세
    const depKeep = max - st.rent * 12 / c;                     // 월세 그대로 둘 때 최대 보증금
    const rentAt = Math.max(0, (max - st.newDep) * c / 12);     // 보증금을 바꿀 때 최대 월세
    $("#rRes").innerHTML = `<h2>갱신 때 올릴 수 있는 최대</h2>
      <div class="big-row">
        <div><div class="label">보증금 그대로면 월세</div><div class="score-big">${won(Math.floor(rentKeep))}</div><div class="note">지금보다 +${won(Math.floor(rentKeep - st.rent))}</div></div>
        <div><div class="label">월세 그대로면 보증금</div><div class="score-big">${won(Math.floor(depKeep))}</div><div class="note">지금보다 +${won(Math.floor(depKeep - st.dep))}</div></div>
        <div><div class="label">보증금 ${won(st.newDep)}이면 월세</div><div class="score-big">${won(Math.floor(rentAt))}</div><div class="note">${st.newDep > max ? "보증금이 한도를 넘어요" : "전환율로 환산"}</div></div>
      </div>
      <div class="callout">지금 계약을 보증금으로 모두 바꾸면 <b>${won(Math.round(total))}</b>(환산보증금), 5% 올리면 <b>${won(Math.floor(max))}</b>까지예요.${st.rent === 0 ? ` 전세라면 보증금은 최대 ${won(Math.floor(st.dep * 1.05))}이에요.` : ""}</div>`;
  };
  draw();
  app.querySelectorAll("input").forEach(el => el.addEventListener("input", draw));
}

// ------------------------------------------------------------------ 머리글: 단지 검색
function setupSearch() {
  const box = $("#q"), res = $("#qres");
  let idx = null, hits = [], cur = -1;
  const show = () => {
    res.hidden = !hits.length;
    res.innerHTML = hits.map((x, i) => `<div class="${i === cur ? "on" : ""}" data-go="#/c/${x[1]}/${x[0]}">${esc(x[2])} <span class="note">${esc(regionName(x[1]))} ${esc(x[3])}${x[4] ? ` · ${x[4]}년` : ""}</span></div>`).join("");
  };
  box.onfocus = async () => { if (!idx) idx = await load("complexes.json").catch(() => []); };
  box.oninput = async () => {
    if (!idx) idx = await load("complexes.json").catch(() => []);
    const q = box.value.trim().replace(/\s/g, "");
    cur = -1; hits = q.length < 2 ? [] : idx.filter(x => x[2].replace(/\s/g, "").includes(q) || x[3].includes(q)).slice(0, 12);
    show();
  };
  box.onkeydown = (e) => {
    if (e.key === "ArrowDown") { cur = Math.min(hits.length - 1, cur + 1); show(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { cur = Math.max(0, cur - 1); show(); e.preventDefault(); }
    else if (e.key === "Enter" && hits.length) { const x = hits[Math.max(0, cur)]; location.hash = `#/c/${x[1]}/${x[0]}`; box.value = ""; hits = []; show(); box.blur(); }
    else if (e.key === "Escape") { hits = []; show(); }
  };
  res.onmousedown = (e) => { const d = e.target.closest("[data-go]"); if (!d) return; location.hash = d.dataset.go; box.value = ""; hits = []; show(); };
  box.onblur = () => setTimeout(() => { res.hidden = true; }, 150);
}

// ------------------------------------------------------------------ 화면: 학교 (학교알리미)
const schoolState = { level: "중", sido: "", region: "", sort: "net", q: "", shown: 50 };
const SCHOOL_PARENT = { "41591": "41590", "41593": "41590", "41595": "41590", "41597": "41590", "41192": "41190", "41194": "41190", "41196": "41190",
  "28125": "28110", "28155": "28110", "28275": "28260", "28290": "28260" };
async function renderSchools(app, regionArg) {
  const D = await load("schools.json").catch(() => null);
  if (!D) { app.innerHTML = `<section class="panel"><div class="empty">학교 정보를 아직 받지 못했어요. 다음 자동 실행 뒤에 보여요.</div></section>`; return; }
  const S = rowsToObjs(D.columns, D.rows), st = schoolState;
  if (regionArg) { st.region = regionArg; st.sido = sidoOf(regionArg); }
  const regOpts = () => `<option value="">${st.sido || "수도권"} 전체</option>` + Object.entries(LATEST.regionNames)
    .filter(([c]) => (!st.sido || sidoOf(c) === st.sido) && !["28110", "28140", "28260", "41190", "41590"].includes(c))
    .sort((a, b) => a[1].localeCompare(b[1], "ko")).map(([c, n]) => `<option value="${c}"${c === st.region ? " selected" : ""}>${esc(n)}</option>`).join("");
  app.innerHTML = `
    <div class="row">
      <div class="seg" id="sLevel">${["초", "중", "고"].map(v => `<button class="tab${v === st.level ? " on" : ""}" data-v="${v}">${v}등학교</button>`).join("")}</div>
      <div class="seg" id="sSido">${["", "서울", "경기", "인천"].map(v => `<button class="tab${v === st.sido ? " on" : ""}" data-v="${v}">${v || "수도권"}</button>`).join("")}</div>
      <select id="sRegion">${regOpts()}</select>
      <input type="search" id="sQ" placeholder="학교 이름" value="${esc(st.q)}">
    </div>
    <section class="cards" id="sCards"></section>
    <section class="panel">
      <div class="row"><h2 style="margin:0">학교 순위</h2><span class="spacer"></span>
        <div class="seg" id="sSort">${[["net", "전입이 많은 순"], ["students", "학생 많은 순"], ["perClass", "학급당 학생 적은 순"]].map(([v, l]) => `<button class="tab${v === st.sort ? " on" : ""}" data-v="${v}">${l}</button>`).join("")}</div></div>
      <div class="tbl-wrap"><table id="sTbl"></table></div>
      <button class="btn" id="sMore" hidden style="margin-top:12px">더 보기</button>
    </section>
    <p class="note"><b>전입이 많은 순</b>은 1년 동안 전학 온 학생에서 전학 간 학생을 뺀 수를 전체 학생 수로 나눈 값(순전입률)이에요. 전입이 많은 학교는 그 학교에 보내려고 이사 오는 수요가 많다는 신호로 흔히 쓰지만, 새 아파트 입주처럼 다른 이유도 있어요. 학생 수 100명 미만 학교는 순위에서 뺐어요.
    특목고·자사고 진학률 같은 졸업생 진로 자료는 학교알리미 오픈API로 제공되지 않아 넣지 못했어요. 학교별 진학 실적은 학교알리미 사이트에서 확인하세요.<br>
    출처: 학교알리미 정보공시(한국교육학술정보원) · ${D.updatedAt} 수집</p>`;
  const inRegion = (s) => !st.region || s.sgg === st.region || s.sgg === SCHOOL_PARENT[st.region] || (st.region === "28125" && s.sgg === "28140");
  const draw = () => {
    let L = S.filter(s => s.level === st.level && (!st.sido || sidoOf(s.sgg) === st.sido) && inRegion(s) && (!st.q || s.name.includes(st.q)));
    const big = L.filter(s => (s.students || 0) >= 100);
    const avg = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    const pc = avg(big.map(s => s.perClass).filter(x => x)), nets = big.filter(s => s.net != null);
    $("#sCards").innerHTML = card("학교 수", L.length.toLocaleString() + "곳", `${st.level}등학교`) +
      card("평균 학급당 학생", pc ? pc.toFixed(1) + "명" : "-", "학생 100명 이상 학교") +
      card("전입이 더 많은 학교", nets.filter(s => s.net > 0).length + "곳", `전체 ${nets.length}곳 중`) +
      card("학생 수 합계", L.reduce((a, s) => a + (s.students || 0), 0).toLocaleString() + "명", "");
    const key = { net: (s) => -(s.net ?? -1e9), students: (s) => -(s.students || 0), perClass: (s) => s.perClass || 1e9 }[st.sort];
    const R = (st.sort === "net" ? big.filter(s => s.net != null) : big).sort((a, b) => key(a) - key(b));
    $("#sTbl").innerHTML = R.length ? `<tr><th class="num">순위</th><th>학교</th><th>지역</th><th class="num">학생 수</th><th class="num">학급당 학생</th><th class="num">교사 1인당</th><th class="num">전입</th><th class="num">전출</th><th class="num">순전입률</th></tr>` +
      R.slice(0, st.shown).map((s, i) => `<tr><td class="num">${i + 1}</td><td>${s.home ? `<a href="${esc(s.home)}" target="_blank" rel="noopener">${esc(s.name)}</a>` : esc(s.name)}<div class="note">${esc(s.found || "")}${s.coedu ? " · " + esc(s.coedu) : ""}</div></td><td>${esc(regionName(s.sgg))}<div class="note">${esc((s.addr || "").split(" ").slice(2, 4).join(" "))}</div></td>
        <td class="num">${s.students?.toLocaleString() ?? "-"}</td><td class="num">${s.perClass?.toFixed(1) ?? "-"}</td><td class="num">${s.perTeacher?.toFixed(1) ?? "-"}</td>
        <td class="num">${s.moveIn ?? "-"}</td><td class="num">${s.moveOut ?? "-"}</td><td class="num">${s.net == null ? "-" : pctHtml(s.net)}</td></tr>`).join("")
      : `<tr><td class="empty">조건에 맞는 학교가 없어요</td></tr>`;
    $("#sMore").hidden = R.length <= st.shown;
  };
  draw();
  const seg2 = (id, k, after) => { $(id).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st[k] = b.dataset.v; st.shown = 50; $(id).querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x === b)); after && after(); draw(); }; };
  seg2("#sLevel", "level"); seg2("#sSort", "sort");
  seg2("#sSido", "sido", () => { st.region = ""; $("#sRegion").innerHTML = regOpts(); });
  $("#sRegion").onchange = (e) => { st.region = e.target.value; st.shown = 50; draw(); };
  $("#sQ").oninput = (e) => { st.q = e.target.value.trim(); st.shown = 50; draw(); };
  $("#sMore").onclick = () => { st.shown += 50; draw(); };
}

// ------------------------------------------------------------------ 화면: 실거래 (왼쪽 필터)
const trState = { sido: "", sgg: "", dong: "", band: "", basis: "date", days: 30, tab: "all", sort: "date", shown: 100 };
const BANDS = [["", "전체"], ["0-40", "~40㎡"], ["40-60", "40~60"], ["60-85", "60~85"], ["85-102", "85~102"], ["102-135", "102~135"], ["135-9999", "135㎡~"]];
const isHigh = (t) => !t.cancel && ((t.prevTop && t.price > t.prevTop) || t.newHigh);
const isDrop = (t) => !t.cancel && t.prevTop && t.price < t.prevTop;
function renderTrades(app, sggArg) {
  const st = trState;
  if (sggArg) { st.sgg = sggArg; st.sido = sidoOf(sggArg); st.dong = ""; }
  if (!LATEST.tracking && st.basis === "seen") st.basis = "date";
  const chip = (id, items, cur) => `<div class="chips2" id="${id}">${items.map(([v, l]) => `<button class="c2${String(v) === String(cur) ? " on" : ""}" data-v="${v}">${l}</button>`).join("")}</div>`;
  app.innerHTML = `
    <div class="tr-layout">
      <aside class="panel tr-filter">
        <h3>지역</h3>
        <select id="fS"><option value="">수도권 전체</option>${["서울", "경기", "인천"].map(s => `<option${s === st.sido ? " selected" : ""}>${s}</option>`).join("")}</select>
        <select id="fG"></select>
        <select id="fD"></select>
        <h3>전용면적</h3>${chip("fB", BANDS, st.band)}
        <h3>기간 <span class="note">기준일</span></h3>
        <div class="seg" id="fBasis"><button data-v="date" class="${st.basis === "date" ? "on" : ""}">계약일</button><button data-v="seen" class="${st.basis === "seen" ? "on" : ""}"${LATEST.tracking ? "" : " disabled title='매일 수집이 쌓이면 쓸 수 있어요'"}>처음 본 날</button></div>
        ${chip("fDays", [[1, "오늘"], [3, "3일"], [7, "7일"], [30, "30일"], [90, "3개월"]], st.days)}
        <p class="note" id="fNote"></p>
      </aside>
      <section class="panel tr-main">
        <div class="row">
          ${chip("fTab", [["all", "전체"], ["high", "신고가"], ["drop", "직전 최고 대비 하락"], ["cancel", "해제"]], st.tab)}
          <span class="spacer"></span>
          <select id="fSort">${[["date", "계약일순"], ["seen", "처음 본 날순"], ["price", "거래가 높은 순"], ["diff", "직전 최고 대비 순"]].map(([v, l]) => `<option value="${v}"${v === st.sort ? " selected" : ""}>${l}</option>`).join("")}</select>
        </div>
        <div class="tbl-wrap"><table id="trT"></table></div>
        <button class="btn" id="trMore" hidden style="margin-top:12px">더 보기</button>
        <p class="note">직전 최고 대비: 같은 단지·같은 면적에서 이 거래 전까지(보관 ${LATEST.historyMonths}개월 안) 가장 비쌌던 거래와 비교해요. 전세가율은 같은 단지·면적의 최근 6개월 전세 중위 보증금 ÷ 매매 중위가예요(통계값).</p>
      </section>
    </div>`;
  const fillG = () => {
    $("#fG").innerHTML = `<option value="">시군구 전체</option>` + Object.entries(LATEST.regionNames).filter(([c]) => st.sido && sidoOf(c) === st.sido && !["28110", "28140", "28260", "41190", "41590"].includes(c))
      .sort((a, b) => a[1].localeCompare(b[1], "ko")).map(([c, n]) => `<option value="${c}"${c === st.sgg ? " selected" : ""}>${esc(n)}</option>`).join("");
    $("#fG").disabled = !st.sido;
    const dongs = [...new Set(TRADES.filter(t => t.sgg === st.sgg).map(t => t.dong))].sort((a, b) => a.localeCompare(b, "ko"));
    $("#fD").innerHTML = `<option value="">동 전체</option>` + dongs.map(d => `<option${d === st.dong ? " selected" : ""}>${esc(d)}</option>`).join("");
    $("#fD").disabled = !st.sgg;
  };
  const draw = () => {
    const since = ymd(new Date(new Date(LATEST.today + "T00:00:00") - (st.days - 1) * 864e5));
    const key = st.basis === "seen" ? "firstSeen" : "date";
    const base = TRADES.filter(t => (!st.sido || sidoOf(t.sgg) === st.sido) && (!st.sgg || t.sgg === st.sgg) && (!st.dong || t.dong === st.dong)
      && inBucket(t.area, st.band) && (t[key] || "") >= since);
    const counts = { all: base.filter(t => !t.cancel).length, high: base.filter(isHigh).length, drop: base.filter(isDrop).length, cancel: base.filter(t => t.cancel).length };
    $("#fTab").querySelectorAll("button").forEach(b => { b.textContent = { all: "전체", high: "신고가", drop: "직전 최고 대비 하락", cancel: "해제" }[b.dataset.v] + " " + counts[b.dataset.v].toLocaleString(); });
    const rows = base.filter(t => st.tab === "all" ? !t.cancel : st.tab === "high" ? isHigh(t) : st.tab === "drop" ? isDrop(t) : t.cancel);
    const diff = (t) => t.prevTop ? t.price / t.prevTop - 1 : -9;
    rows.sort({ date: (a, b) => b.date.localeCompare(a.date), seen: (a, b) => (b.firstSeen || "").localeCompare(a.firstSeen || "") || b.date.localeCompare(a.date),
      price: (a, b) => b.price - a.price, diff: (a, b) => diff(b) - diff(a) }[st.sort]);
    $("#fNote").textContent = st.basis === "seen" ? "이 대시보드가 매일 수집하면서 처음 확인한 날짜 기준이에요." : "계약일 기준이에요. 신고는 계약 후 30일 안에 해서 최근 거래는 나중에 더 늘어나요.";
    $("#trT").innerHTML = rows.length ? `<tr><th>단지 · 지역</th><th class="num">전용</th><th class="num">층</th><th class="num">거래가</th><th class="num">직전 최고 대비</th><th class="num">전세가율</th><th class="num">계약일</th><th class="num">처음 본 날</th></tr>` +
      rows.slice(0, st.shown).map(t => {
        const d = t.prevTop ? t.price - t.prevTop : null;
        const badge = isHigh(t) ? `<span class="badge b-high">신고가</span>` : t.cancel ? `<span class="badge b-cancel">해제 ${esc(t.cancelDate || "")}</span>` : "";
        return `<tr><td>${cLink(t.sgg, t.cid, t.apt)}${badge}<div class="note">${esc(regionName(t.sgg))} ${esc(t.dong)}</div></td><td class="num">${t.area}㎡</td><td class="num">${t.floor ?? ""}층</td>
          <td class="num"><b>${won(t.price)}</b></td><td class="num">${d == null ? `<span class="note">첫 거래</span>` : `<span class="${d >= 0 ? "up" : "down"}">${d >= 0 ? "+" : "−"}${won(Math.abs(d))}</span> <span class="note">(${(d / t.prevTop * 100).toFixed(1)}%)</span>`}</td>
          <td class="num">${t.jr != null ? `${Math.round(t.jr)}% <span class="jrbar"><i style="width:${Math.min(100, t.jr)}%"></i></span>` : `<span class="note">-</span>`}</td>
          <td class="num">${t.date.slice(2).replace(/-/g, ".")}</td><td class="num">${t.firstSeen ? t.firstSeen.slice(2).replace(/-/g, ".") : "-"}</td></tr>`;
      }).join("") : `<tr><td class="empty">조건에 맞는 거래가 없어요</td></tr>`;
    $("#trMore").hidden = rows.length <= st.shown;
  };
  fillG(); draw();
  $("#fS").onchange = (e) => { st.sido = e.target.value; st.sgg = ""; st.dong = ""; fillG(); st.shown = 100; draw(); };
  $("#fG").onchange = (e) => { st.sgg = e.target.value; st.dong = ""; fillG(); st.shown = 100; draw(); };
  $("#fD").onchange = (e) => { st.dong = e.target.value; st.shown = 100; draw(); };
  const chipClick = (id, k, num) => { $(id).onclick = (e) => { const b = e.target.closest("button"); if (!b || b.disabled) return; st[k] = num ? +b.dataset.v : b.dataset.v; $(id).querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); st.shown = 100; draw(); }; };
  chipClick("#fB", "band"); chipClick("#fDays", "days", true); chipClick("#fTab", "tab"); chipClick("#fBasis", "basis");
  $("#fSort").onchange = (e) => { st.sort = e.target.value; draw(); };
  $("#trMore").onclick = () => { st.shown += 100; draw(); };
}

// ------------------------------------------------------------------ 지역 탐색 (시도 → 시군구 → 동)
const exState = { sido: "서울", sgg: "", dong: "", sort: "n", shown: 50 };
const EX_SKIP = ["28110", "28140", "28260", "41190", "41590"];
async function renderExplore(app, sggArg) {
  const st = exState;
  if (sggArg && sggArg !== st.sgg) { st.sgg = sggArg; st.sido = sidoOf(sggArg); st.dong = ""; st.shown = 50; }
  const sggs = Object.entries(LATEST.regionNames).filter(([c]) => sidoOf(c) === st.sido && !EX_SKIP.includes(c) && c.length === 5).sort((a, b) => a[1].localeCompare(b[1], "ko"));
  if (!st.sgg || sidoOf(st.sgg) !== st.sido) st.sgg = sggs[0]?.[0] || "";
  app.innerHTML = `
    <section class="panel">
      <div class="row">
        <div class="seg" id="xS">${["서울", "경기", "인천"].map(s => `<button class="${s === st.sido ? "on" : ""}" data-v="${s}">${s}</button>`).join("")}</div>
        <select id="xG">${sggs.map(([c, n]) => `<option value="${c}"${c === st.sgg ? " selected" : ""}>${esc(n)}</option>`).join("")}</select>
        <span class="spacer"></span>${starR(st.sgg)}
      </div>
      <div class="chips2" id="xD" style="margin-top:10px"><span class="note">동 불러오는 중…</span></div>
    </section>
    <section class="cards" id="xCards"></section>
    <section class="panel"><h2>이 지역 거래 구성 <span class="note">최근 3개월 · 실거래 건수로 센 비율</span></h2><div id="xMix"></div></section>
    <div class="grid2">
      <section class="panel"><h2>신고가 TOP <span class="note">최근 3개월 · 직전 최고 대비 오른 폭</span></h2><div class="tbl-wrap"><table id="xHi"></table></div></section>
      <section class="panel"><h2>지역 수급</h2><div id="xSup"></div></section>
    </div>
    <section class="panel"><div class="row"><h2 style="margin:0">단지 목록</h2><span class="spacer"></span>
      <select id="xSort">${[["n", "거래 많은 순"], ["walk", "역에서 가까운 순"], ["last", "최근 거래가 높은 순"], ["drop", "최고가 대비 많이 내린 순"], ["built", "새 아파트 순"], ["jr", "전세가율 높은 순"]].map(([v, l]) => `<option value="${v}"${v === st.sort ? " selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="tbl-wrap"><table id="xList"></table></div><div id="xMore" style="text-align:center;margin-top:10px"></div>
      <p class="note">대표 면적은 보관 기간(${LATEST.historyMonths}개월) 거래가 가장 많은 면적이에요. 역대 최고도 이 기간 안의 실거래 최고가예요. 전세가율은 최근 6개월 전세 중위 보증금 ÷ 매매 중위가(통계값)예요.</p>
    </section>`;
  $("#xS").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st.sido = b.dataset.v; st.sgg = ""; st.dong = ""; renderExplore(app); };
  $("#xG").onchange = (e) => { location.hash = `#/explore/${e.target.value}`; };
  const [C, R, A, S] = await Promise.all([load(`complex/${st.sgg}.json`).catch(() => ({})), load("regions.json").catch(() => null), load("apply.json").catch(() => null), load("supply.json").catch(() => null)]);
  const list = Object.entries(C).map(([cid, c]) => {
    const ar = Object.entries(c.areas || {}).sort((a, b) => b[1].n - a[1].n)[0];
    if (!ar) return null;
    const [area, v] = ar;
    return { cid, apt: c.apt, dong: c.dong, built: c.built, geo: c.geo, area: +area, n: Object.values(c.areas).reduce((s, x) => s + x.n, 0), peak: v.peak, last: v.last, jr: v.jr };
  }).filter(Boolean);
  const dongs = [...new Set(list.map(x => x.dong))].sort((a, b) => a.localeCompare(b, "ko"));
  if (st.dong && !dongs.includes(st.dong)) st.dong = "";
  $("#xD").innerHTML = [["", "동 전체"]].concat(dongs.map(d => [d, d])).map(([v, l]) => `<button class="c2${v === st.dong ? " on" : ""}" data-v="${esc(v)}">${esc(l)}</button>`).join("");
  const draw = () => {
    const today = new Date(LATEST.today + "T00:00:00"), d30 = ymd(new Date(today - 29 * 864e5)), d90 = ymd(new Date(today - 89 * 864e5)), d60 = ymd(new Date(today - 59 * 864e5));
    const T = TRADES.filter(t => t.sgg === st.sgg && (!st.dong || t.dong === st.dong) && !t.cancel);
    const t30 = T.filter(t => t.date >= d30), t60 = T.filter(t => t.date >= d60 && t.date < d30);
    const ppy = (arr) => { const v = arr.map(t => t.price / (t.area / 3.3058)).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
    const L = list.filter(x => !st.dong || x.dong === st.dong);
    const jrs = L.map(x => x.jr).filter(v => v != null).sort((a, b) => a - b);
    const w = !st.dong ? R?.win?.["30"]?.["전체"]?.[st.sgg] : null;
    const name = regionName(st.sgg) + (st.dong ? " " + st.dong : "");
    const p30 = ppy(t30), p60 = ppy(t60);
    $("#xCards").innerHTML =
      card("최근 30일 거래", t30.length.toLocaleString() + "건", `직전 30일 ${t60.length.toLocaleString()}건 · 계약일 기준 (신고 늦게 들어와요)`) +
      card("30일 중위 평당가", p30 ? won(Math.round(p30)) : "-", p30 && p60 ? `직전 30일 대비 ${pctHtml((p30 / p60 - 1) * 100)} · 통계값` : "통계값") +
      card("가격 변화", w?.[0] != null ? pctHtml(w[0]) : "-", w ? `같은 단지·면적 ${w[1]}쌍 비교 · 30일` : st.dong ? "동 단위는 표본이 적어 시군구에서만 보여줘요" : "비교쌍이 부족해요") +
      card("신고가 (30일)", t30.filter(isHigh).length + "건", `직전 최고 대비 하락 ${t30.filter(isDrop).length}건`) +
      card("전세가율", jrs.length >= 3 ? jrs[Math.floor(jrs.length / 2)].toFixed(1) + "%" : "-", jrs.length >= 3 ? `단지 ${jrs.length}곳 중위값 · 통계값` : "전세 자료를 모으는 중이에요");
    $("#xMix").innerHTML = mixDonuts(T.filter(t => t.date >= d90), "최근 3개월");
    const hi = T.filter(t => t.date >= d90 && isHigh(t) && t.prevTop).sort((a, b) => (b.price / b.prevTop) - (a.price / a.prevTop)).slice(0, 10);
    $("#xHi").innerHTML = hi.length ? `<tr><th>단지</th><th class="num">거래가</th><th class="num">직전 최고 대비</th><th class="num">계약일</th></tr>` + hi.map(t =>
      `<tr><td>${cLink(t.sgg, t.cid, t.apt)}<div class="note">${esc(t.dong)} · ${t.area}㎡</div></td><td class="num"><b>${won(t.price)}</b></td><td class="num"><span class="up">+${won(t.price - t.prevTop)}</span> <span class="note">(${((t.price / t.prevTop - 1) * 100).toFixed(1)}%)</span></td><td class="num">${t.date.slice(2).replace(/-/g, ".")}</td></tr>`).join("")
      : `<tr><td class="empty">최근 3개월 신고가가 없어요</td></tr>`;
    const notices = (A?.notices || []).filter(n => String(n.sgg || "") === st.sgg);
    renderSupply($("#xSup"), S, st.sgg, name, notices.length, L);
    const sorters = { n: (a, b) => b.n - a.n, walk: (a, b) => (a.geo?.st?.[0]?.[2] ?? 999) - (b.geo?.st?.[0]?.[2] ?? 999), last: (a, b) => b.last[0] - a.last[0], drop: (a, b) => (a.last[0] / a.peak[0]) - (b.last[0] / b.peak[0]), built: (a, b) => (b.built || 0) - (a.built || 0), jr: (a, b) => (b.jr ?? -1) - (a.jr ?? -1) };
    const rows = [...L].sort(sorters[st.sort]);
    $("#xList").innerHTML = rows.length ? `<tr><th>단지</th><th class="num">입주</th><th class="num">대표 면적</th><th class="num">역대 최고</th><th class="num">최근 거래</th><th class="num">최고 대비</th><th class="num">전세가율</th><th>가까운 역</th><th class="num">거래 수</th></tr>` +
      rows.slice(0, st.shown).map(x => `<tr><td>${cLink(st.sgg, x.cid, x.apt)}<div class="note">${esc(x.dong)}</div></td><td class="num">${x.built || "-"}</td><td class="num">${x.area}㎡ <span class="note">(${pyeong(x.area)}평)</span></td>
        <td class="num">${won(x.peak[0])}<div class="note">${x.peak[1].slice(2).replace(/-/g, ".")}</div></td><td class="num"><b>${won(x.last[0])}</b><div class="note">${x.last[1].slice(2).replace(/-/g, ".")}</div></td>
        <td class="num">${pctHtml((x.last[0] / x.peak[0] - 1) * 100)}</td><td class="num">${x.jr != null ? Math.round(x.jr) + "%" : `<span class="note">-</span>`}</td><td>${x.geo?.st?.[0] ? `${esc(x.geo.st[0][0])}<div class="note">도보 약 ${x.geo.st[0][2]}분</div>` : `<span class="note">-</span>`}</td><td class="num">${x.n}</td></tr>`).join("")
      : `<tr><td class="empty">거래된 단지가 없어요</td></tr>`;
    $("#xMore").innerHTML = rows.length > st.shown ? `<button class="btn" id="xMoreBtn">더 보기 (${st.shown} / ${rows.length}곳)</button>` : "";
    if ($("#xMoreBtn")) $("#xMoreBtn").onclick = () => { st.shown += 50; draw(); };
  };
  $("#xD").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st.dong = b.dataset.v; st.shown = 50; $("#xD").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); draw(); };
  $("#xSort").onchange = (e) => { st.sort = e.target.value; st.shown = 50; draw(); };
  draw();
}


// 지역 수급 (KOSIS 통계값)
function renderSupply(el, S, sgg, name, nNotice, L) {
  const sido = sgg.slice(0, 2), sidoNm = sidoOf(sgg);
  const kv = (k, v, h = "") => `<div class="xkv"><span>${k}${h ? `<div class="note">${h}</div>` : ""}</span><b>${v}</b></div>`;
  const ym = (m) => m ? `${m.slice(2, 4)}.${m.slice(4)}` : "-";
  if (!S || !(S.unsold || S.buyers || S.completion)) {
    el.innerHTML = kv(`${esc(name)} 청약 공고 (보관분)`, nNotice + "건") + kv("2020년 이후 준공 단지", L.filter(x => (x.built || 0) >= 2020).length + "곳") +
      `<p class="note">미분양·준공 물량·외지인 매입 통계는 다음 자동 수집 때 채워져요.</p>`;
    return;
  }
  const U = S.unsold, B = S.buyers, Cm = S.completion;
  const u = U?.data?.[sgg], us = U?.data?.[sido], ui = u ? u.length - 1 : -1;
  const uLast = u?.[ui], u3 = u?.[ui - 3], u12 = u?.[ui - 12];
  const cityNote = U?.cityLevel?.[sgg] ? `${esc(U.cityLevel[sgg])} 전체 숫자예요 (구별 통계 없음)` : "";
  const b = B?.data?.[sgg], sum3 = (arr, k) => arr ? arr.slice(-3).reduce((s, x) => s + (x?.[k] || 0), 0) : 0;
  const bt = sum3(b, 0), bOut = bt - sum3(b, 1), bSeoul = sum3(b, 3);
  const bPrev = b ? b.slice(-15, -12) : null, bpt = bPrev ? bPrev.reduce((s, x) => s + (x?.[0] || 0), 0) : 0, bpOut = bpt - (bPrev ? bPrev.reduce((s, x) => s + (x?.[1] || 0), 0) : 0);
  const c = Cm?.data?.[sido], c12 = c ? c.slice(-12).reduce((s, x) => s + (x || 0), 0) : null, cPrev12 = c && c.length >= 24 ? c.slice(-24, -12).reduce((s, x) => s + (x || 0), 0) : null;
  const pct = (a, t) => t ? (a / t * 100).toFixed(1) + "%" : "-";
  el.innerHTML =
    `<div class="seg" id="supT" style="margin-bottom:8px"><button class="on" data-v="u">미분양</button><button data-v="b">외지인 매입</button><button data-v="c">아파트 준공 (${sidoNm})</button></div>
     <div id="supC"></div>` +
    (bt ? `<div style="margin:12px 0 4px">${donut("누가 샀나 (최근 3달 아파트 매매)", [{ label: "같은 시군구 사람", value: sum3(b, 1), color: CAT[4] }, { label: "같은 시도 다른 시군구", value: sum3(b, 2), color: CAT[2] }, { label: "서울 사람", value: sum3(b, 3), color: CAT[0] }, { label: "그 밖의 지역", value: sum3(b, 4), color: CAT[1] }], pct(bOut, bt), "외지인")}</div>` : "") +
    kv("미분양", uLast != null ? uLast.toLocaleString() + "호" : "-", `${ym(U?.months?.[ui])} 기준${u3 != null ? ` · 3달 전 ${u3.toLocaleString()}호` : ""}${u12 != null ? ` · 1년 전 ${u12.toLocaleString()}호` : ""}${cityNote ? " · " + cityNote : ""}`) +
    kv("외지인 매입 비율", bt ? pct(bOut, bt) : "-", bt ? `최근 3달 아파트 매매 ${bt.toLocaleString()}건 중 다른 시군구 사람이 산 비율${bpt ? ` · 1년 전 ${pct(bpOut, bpt)}` : ""}${sido !== "11" ? ` · 서울 사람 ${pct(bSeoul, bt)}` : ""}` : "통계 없음") +
    kv(`${sidoNm} 아파트 준공 (최근 12달)`, c12 != null ? c12.toLocaleString() + "호" : "-", c12 != null ? `준공 = 입주가 시작되는 물량에 가까워요${cPrev12 ? ` · 그 전 12달 ${cPrev12.toLocaleString()}호` : ""} · 시도 단위 통계` : "") +
    kv(`${esc(name)} 청약 공고 (보관분)`, nNotice + "건") +
    `<p class="note" style="margin-top:8px">통계값이에요 (실거래 한 건 한 건이 아님). 출처: ${esc(S.source || "통계청 KOSIS")}. 공표가 1~2달 늦어요.</p>`;
  const draw = (k) => {
    const box = $("#supC");
    if (k === "u") {
      if (!u) { box.innerHTML = `<div class="empty">이 지역 미분양 통계가 없어요</div>`; return; }
      lineChart(box, { xs: U.months, height: 180, label: "미분양 추이", series: [{ name: "미분양", color: SERIES[0], values: u }], yFmt: (v) => Math.round(v).toLocaleString(), zeroBase: true,
        tipRows: (i) => `<div>미분양 ${u[i] != null ? u[i].toLocaleString() + "호" : "-"}</div>${us?.[i] != null ? `<div class="note">${sidoNm} 전체 ${us[i].toLocaleString()}호</div>` : ""}` });
    } else if (k === "b") {
      if (!b) { box.innerHTML = `<div class="empty">이 지역 매입자 거주지 통계가 없어요</div>`; return; }
      const r = b.map(x => x && x[0] >= 5 ? (x[0] - (x[1] || 0)) / x[0] * 100 : null);
      lineChart(box, { xs: B.months, height: 180, label: "외지인 매입 비율", series: [{ name: "외지인 비율", color: SERIES[0], values: r }], yFmt: (v) => Math.round(v) + "%",
        tipRows: (i) => b[i] ? `<div>외지인 ${r[i] != null ? r[i].toFixed(1) + "%" : "-"}</div><div class="note">전체 ${b[i][0]}건 · 같은 시군구 ${b[i][1] ?? "-"} · 서울 ${b[i][3] ?? "-"}</div>` : `<div class="note">통계 없음</div>` });
    } else {
      if (!c) { box.innerHTML = `<div class="empty">준공 통계가 없어요</div>`; return; }
      lineChart(box, { xs: Cm.months, height: 180, label: "아파트 준공", series: [{ name: "준공", color: SERIES[0], values: c }], yFmt: (v) => Math.round(v).toLocaleString(), zeroBase: true,
        tipRows: (i) => `<div>${sidoNm} 아파트 준공 ${c[i] != null ? c[i].toLocaleString() + "호" : "-"}</div>` });
    }
  };
  draw("u");
  $("#supT").onclick = (e) => { const bt2 = e.target.closest("button"); if (!bt2) return; $("#supT").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === bt2)); draw(bt2.dataset.v); };
}


// 단지 위치·주변 (OpenStreetMap 위치 + 학교알리미 좌표, 도보 시간은 어림값)
const WALK_NOTE = "도보 시간은 직선거리에 1.3을 곱하고 시속 4km(분속 67m)로 나눈 어림값이에요. 실제 길찾기와 다를 수 있어요.";
const isStationArea = (g) => g?.st?.[0] && g.st[0][2] <= 10;
function mapLinks(c, sgg) {
  const q = encodeURIComponent(`${regionName(sgg)} ${c.dong} ${c.apt}`);
  const k = c.geo?.ll ? `https://map.kakao.com/link/map/${encodeURIComponent(c.apt)},${c.geo.ll[0]},${c.geo.ll[1]}` : `https://map.kakao.com/link/search/${q}`;
  return `<a class="btn" href="#/map/${esc(sgg)}">동네 단지 지도</a><a class="btn" target="_blank" rel="noopener" href="https://map.naver.com/p/search/${q}">네이버 지도</a><a class="btn" target="_blank" rel="noopener" href="${k}">카카오맵</a>`;
}
function renderGeo(el, c, sgg) {
  const g = c.geo;
  const fmtM = (m) => m >= 1000 ? (m / 1000).toFixed(1) + "km" : m + "m";
  const row = (label, name, m, min) => `<div class="xkv"><span>${label} <b style="font-weight:600">${esc(name)}</b></span><span><b>도보 약 ${min}분</b> <span class="note">· ${fmtM(m)}</span></span></div>`;
  if (!g) {
    el.innerHTML = `<div class="row"><h2 style="margin:0">위치·주변</h2><span class="spacer"></span>${mapLinks(c, sgg)}</div>
      <p class="note">이 단지는 지도 자료(OpenStreetMap)에서 위치를 찾지 못했어요. 지도 버튼으로 직접 확인해 주세요.</p>`;
    return;
  }
  const st = g.st || [], sc = g.sc || {};
  el.innerHTML = `<div class="row"><h2 style="margin:0">위치·주변</h2>${isStationArea(g) ? `<span class="badge b-high" style="background:var(--ink);color:var(--surface)">역세권</span>` : ""}<span class="spacer"></span>${mapLinks(c, sgg)}</div>
    <div id="gMap" class="minimap"></div>
    <div class="grid2" style="margin-top:6px">
      <div><h3 class="note" style="margin:6px 0">가까운 역</h3>${st.length ? st.map(x => row("", x[0], x[1], x[2])).join("") : `<p class="note">2.5km 안에 역이 없어요</p>`}</div>
      <div><h3 class="note" style="margin:6px 0">가까운 학교</h3>${["초", "중", "고"].map(l => sc[l] ? row(l, sc[l][0], sc[l][1], sc[l][2]) : `<div class="xkv"><span>${l}</span><span class="note">3km 안에 없음</span></div>`).join("")}</div>
    </div>
    <p class="note" style="margin-top:8px">${WALK_NOTE} 역세권은 가장 가까운 역까지 도보 10분 이내로 표시했어요. 위치 출처: © OpenStreetMap 기여자 (단지 이름으로 찾은 위치라 가끔 틀릴 수 있어요), 학교 위치: 학교알리미.</p>`;
  miniMap($("#gMap"), c);
}

// ------------------------------------------------------------------ 단지 지도 (Leaflet + OpenStreetMap 바탕지도)
const TILE = { url: "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", attr: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> 기여자 &copy; <a href="https://carto.com/attributions" target="_blank">CARTO</a>' };
const DROP_COLORS = [[-3, "#d1492e", "최고가 근처 (−3% 이내)"], [-10, "#e8a33d", "−3~−10%"], [-20, "#7d9cbf", "−10~−20%"], [-999, "#2f5d8a", "−20% 넘게 내림"]];
const dropColor = (p) => p == null ? "#9a9a9a" : DROP_COLORS.find(([t]) => p >= t)[1];
const LV_COLOR = { 초: "#3c8d5a", 중: "#7b5ea7", 고: "#b0476b" };
const mapState = { sido: "서울", sgg: "", layers: { st: true, 초: true, 중: false, 고: false }, onlyStation: false };
let STATIONS = null, SCHOOL_PTS = null;
async function loadMapRefs() {
  if (!STATIONS) STATIONS = (await load("stations.json").catch(() => ({ rows: [] }))).rows;
  if (!SCHOOL_PTS) { const d = await load("schools.json").catch(() => null); SCHOOL_PTS = d ? rowsToObjs(d.columns, d.rows).filter(s => s.lat && s.lng) : []; }
}
function baseMap(el, center, zoom) {
  const m = L.map(el, { scrollWheelZoom: true, zoomControl: true }).setView(center, zoom);
  L.tileLayer(TILE.url, { attribution: TILE.attr, subdomains: "abcd", maxZoom: 19 }).addTo(m);
  return m;
}
const stIcon = (nm) => L.divIcon({ className: "mk-st", html: `<span>${esc(nm.replace(/역$/, ""))}</span>`, iconSize: null });
const scIcon = (lv) => L.divIcon({ className: "mk-sc", html: `<span style="background:${LV_COLOR[lv]}">${lv}</span>`, iconSize: [18, 18], iconAnchor: [9, 9] });
function addRefLayers(m, layers, bounds) {
  const g = L.layerGroup().addTo(m);
  const inB = (la, ln) => !bounds || bounds.contains([la, ln]);
  if (layers.st) for (const [nm, la, ln] of STATIONS) if (inB(la, ln)) L.marker([la, ln], { icon: stIcon(nm), zIndexOffset: 500 }).bindTooltip(esc(nm.endsWith("역") ? nm : nm + "역")).addTo(g);
  for (const lv of ["초", "중", "고"]) if (layers[lv]) for (const s of SCHOOL_PTS) if (s.level === lv && inB(s.lat, s.lng))
    L.marker([s.lat, s.lng], { icon: scIcon(lv) }).bindTooltip(`${esc(s.name)}${s.students ? ` · 학생 ${Math.round(s.students).toLocaleString()}명` : ""}`).addTo(g);
  return g;
}
async function renderMapPage(app, sggArg) {
  const st = mapState;
  if (sggArg) { st.sgg = sggArg; st.sido = sidoOf(sggArg); }
  const sggs = Object.entries(LATEST.regionNames).filter(([c]) => sidoOf(c) === st.sido && !EX_SKIP.includes(c) && c.length === 5).sort((a, b) => a[1].localeCompare(b[1], "ko"));
  if (!st.sgg || sidoOf(st.sgg) !== st.sido) st.sgg = sggs[0]?.[0] || "";
  app.innerHTML = `
    <section class="panel">
      <div class="row">
        <div class="seg" id="mpS">${["서울", "경기", "인천"].map(s => `<button class="${s === st.sido ? "on" : ""}" data-v="${s}">${s}</button>`).join("")}</div>
        <select id="mpG">${sggs.map(([c, n]) => `<option value="${c}"${c === st.sgg ? " selected" : ""}>${esc(n)}</option>`).join("")}</select>
        <span class="spacer"></span>
        <div class="chips2" id="mpL">${[["st", "역"], ["초", "초등"], ["중", "중등"], ["고", "고등"]].map(([k, l]) => `<button class="c2${st.layers[k] ? " on" : ""}" data-v="${k}">${l}</button>`).join("")}
          <button class="c2${st.onlyStation ? " on" : ""}" data-v="only">역세권 단지만</button></div>
      </div>
      <div id="bigMap" class="bigmap"></div>
      <div class="legend" style="margin-top:10px">${DROP_COLORS.map(([, c, l]) => `<span><i style="background:${c};height:10px;width:10px;border-radius:50%"></i>${l}</span>`).join("")}<span><i style="background:#9a9a9a;height:10px;width:10px;border-radius:50%"></i>거래 적음</span><span class="note">· 점 크기 = 거래 수 · 색 = 대표 면적의 최근 거래가가 보관 기간 최고가보다 얼마나 낮은지</span></div>
      <p class="note" id="mpNote"></p>
    </section>`;
  $("#mpS").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st.sido = b.dataset.v; st.sgg = ""; renderMapPage(app); };
  $("#mpG").onchange = (e) => { location.hash = `#/map/${e.target.value}`; };
  $("#mpL").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; const k = b.dataset.v; if (k === "only") st.onlyStation = !st.onlyStation; else st.layers[k] = !st.layers[k]; renderMapPage(app); };
  const [C] = await Promise.all([load(`complex/${st.sgg}.json`).catch(() => ({})), loadMapRefs()]);
  const all = Object.entries(C), withGeo = all.filter(([, c]) => c.geo?.ll);
  const shown = withGeo.filter(([, c]) => !st.onlyStation || isStationArea(c.geo));
  if (typeof L === "undefined") { $("#bigMap").innerHTML = `<div class="empty">지도 라이브러리를 불러오지 못했어요</div>`; return; }
  const pts = withGeo.map(([, c]) => c.geo.ll);
  const center = pts.length ? [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length] : [37.55, 126.98];
  const m = baseMap($("#bigMap"), center, 13);
  if (pts.length > 1) m.fitBounds(L.latLngBounds(pts).pad(0.05));
  addRefLayers(m, st.layers, L.latLngBounds(pts.length ? pts : [center]).pad(0.3));
  for (const [cid, c] of shown) {
    const ar = Object.entries(c.areas || {}).sort((a, b) => b[1].n - a[1].n)[0];
    if (!ar) continue;
    const [area, v] = ar, n = Object.values(c.areas).reduce((s, x) => s + x.n, 0);
    const drop = v.n >= 3 ? (v.last[0] / v.peak[0] - 1) * 100 : null;
    const s0 = c.geo.st?.[0];
    L.circleMarker(c.geo.ll, { radius: Math.min(14, 4 + Math.sqrt(n) * 0.6), color: "#fff", weight: 1.5, fillColor: dropColor(drop), fillOpacity: 0.9 })
      .bindTooltip(esc(c.apt))
      .bindPopup(`<b>${esc(c.apt)}</b>${isStationArea(c.geo) ? ` <span class="badge" style="background:#222;color:#fff">역세권</span>` : ""}<div class="note">${esc(c.dong)}${c.built ? ` · ${c.built}년` : ""} · 거래 ${n}건</div>
        <div style="margin-top:6px">${area}㎡ (${pyeong(+area)}평) 최근 <b>${won(v.last[0])}</b> <span class="note">${v.last[1]}</span></div>
        <div>보관 기간 최고 ${won(v.peak[0])} ${drop != null ? `(${drop >= 0 ? "+" : ""}${drop.toFixed(1)}%)` : ""}</div>
        ${s0 ? `<div>${esc(s0[0])} 도보 약 ${s0[2]}분</div>` : ""}${["초", "중", "고"].filter(l => c.geo.sc?.[l]).map(l => `<div class="note">${l} ${esc(c.geo.sc[l][0])} 약 ${c.geo.sc[l][2]}분</div>`).join("")}
        <div style="margin-top:6px"><a href="#/c/${esc(st.sgg)}/${esc(cid)}">단지 상세 보기 →</a></div>`)
      .addTo(m);
  }
  $("#mpNote").textContent = `${regionName(st.sgg)} 거래 단지 ${all.length.toLocaleString()}곳 중 ${withGeo.length.toLocaleString()}곳을 지도에 표시했어요${st.onlyStation ? ` (역세권 ${shown.length}곳)` : ""}. 위치는 OpenStreetMap에 등록된 단지 이름으로 찾아서, 이름이 없는 단지는 빠져 있어요. 도보 시간은 직선거리 × 1.3 ÷ 시속 4km 어림값이에요. 학교 위치: 학교알리미.`;
}
function miniMap(el, c) {
  if (typeof L === "undefined" || !c.geo?.ll) return;
  loadMapRefs().then(() => {
    const m = baseMap(el, c.geo.ll, 15);
    const b = [c.geo.ll];
    for (const s of c.geo.st || []) if (s[4]) { L.marker([s[4], s[5]], { icon: stIcon(s[0]) }).bindTooltip(`${esc(s[0])} 도보 약 ${s[2]}분`).addTo(m); b.push([s[4], s[5]]); }
    for (const [lv, s] of Object.entries(c.geo.sc || {})) if (s[3]) { L.marker([s[3], s[4]], { icon: scIcon(lv) }).bindTooltip(`${esc(s[0])} 도보 약 ${s[2]}분`).addTo(m); b.push([s[3], s[4]]); }
    L.circleMarker(c.geo.ll, { radius: 9, color: "#fff", weight: 2, fillColor: "#1f1f1f", fillOpacity: 1 }).bindTooltip(esc(c.apt), { permanent: true, direction: "top", offset: [0, -8] }).addTo(m);
    if (b.length > 1) m.fitBounds(L.latLngBounds(b).pad(0.15), { maxZoom: 16 });
  });
}

// ------------------------------------------------------------------ 위쪽 시장 요약 띠
async function renderStrip() {
  const s = LATEST.summary, N = await load("news.json").catch(() => null), I = N?.indicators || {};
  const last = (id) => I[id]?.points?.at(-1);
  const t = LATEST.today;
  const item = (l, v, cls = "") => `<span class="st-i"><span class="st-l">${l}</span> <b class="${cls}">${v}</b></span>`;
  const hiCount = TRADES.filter(x => x.firstSeen === t && isHigh(x)).length, dropCount = TRADES.filter(x => x.firstSeen === t && isDrop(x)).length;
  const parts = [
    `<span class="st-i"><b>시장 요약</b> <span class="st-l">기준 ${+t.slice(5, 7)}.${+t.slice(8)} ${LATEST.tracking ? "신고분" : "계약분"}</span></span>`,
    LATEST.tracking ? item("오늘 신고가", hiCount + "건", "up") + item("직전 최고 대비 하락", dropCount + "건", "down") + item("오늘 새 거래", s.newToday.toLocaleString() + "건") : "",
    item("해제 신고(7일)", s.cancelled + "건"), item("7일 거래", s.last7days.toLocaleString() + "건"),
    last("base") ? item("기준금리", last("base")[1].toFixed(2) + "%") : "",
    last("mortgage") ? item("주담대", last("mortgage")[1].toFixed(2) + "%") : "",
    last("usdkrw") ? item("원/달러", Math.round(last("usdkrw")[1]).toLocaleString() + "원") : "",
    `<a class="st-i st-link" href="#/guide">기준·출처</a>`,
  ];
  $("#strip").innerHTML = `<div class="strip-in">${parts.join("")}</div>`;
}

// 단지 상세: 매매·전세 점 + 3개월 중위선 + 전세갭
function dealChart(el, sale, rent, years) {
  const W = Math.max(320, el.clientWidth), H = 300, m = { l: 56, r: 16, t: 12, b: 26 };
  const end = new Date(LATEST.today + "T00:00:00"), start = years ? new Date(end - years * 365.25 * 864e5) : new Date(Math.min(...sale.concat(rent).map(p => +new Date(p[0] + "T00:00:00")), +end - 365 * 864e5));
  const S = sale.filter(p => new Date(p[0]) >= start), R = rent.filter(p => new Date(p[0]) >= start);
  const all = S.concat(R).map(p => p[1]);
  if (!all.length) { el.innerHTML = `<div class="empty">이 기간에 거래가 없어요</div>`; return; }
  const ticks = niceTicks(Math.min(...all) * 0.95, Math.max(...all) * 1.02);
  const y0 = ticks[0], y1 = ticks.at(-1), iw = W - m.l - m.r, ih = H - m.t - m.b;
  const X = (d) => m.l + (new Date(d + "T00:00:00") - start) / (end - start) * iw, Y = (v) => m.t + ih - (v - y0) / (y1 - y0) * ih;
  // 월별 3개월 이동 중위값
  const months = []; for (let d = new Date(start.getFullYear(), start.getMonth(), 1); d <= end; d.setMonth(d.getMonth() + 1)) months.push(ymd(d).slice(0, 7));
  const roll = (pts) => months.map((mo, i) => { const lo = months[Math.max(0, i - 2)]; const v = pts.filter(p => p[0].slice(0, 7) >= lo && p[0].slice(0, 7) <= mo).map(p => p[1]).sort((a, b) => a - b); return v.length ? [mo + "-15", v[Math.floor(v.length / 2)]] : null; });
  const ms = roll(S), mr = roll(R);
  const line = (arr) => { let d = "", pen = false; arr.forEach(p => { if (!p) { pen = false; return; } d += (pen ? "L" : "M") + X(p[0]).toFixed(1) + "," + Y(p[1]).toFixed(1); pen = true; }); return d; };
  let band = "";
  months.forEach((_, i) => { if (ms[i] && mr[i] && months[i + 1] && ms[i + 1] && mr[i + 1]) band += `<path d="M${X(ms[i][0])},${Y(ms[i][1])}L${X(ms[i + 1][0])},${Y(ms[i + 1][1])}L${X(mr[i + 1][0])},${Y(mr[i + 1][1])}L${X(mr[i][0])},${Y(mr[i][1])}Z" class="gap"/>`; });
  let svg = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="매매·전세 실거래"><g class="axis">`;
  for (const t of ticks) svg += `<line class="gridline" x1="${m.l}" x2="${m.l + iw}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end">${eokShort(t)}</text>`;
  const yrs = []; for (let y = start.getFullYear() + 1; y <= end.getFullYear(); y++) yrs.push(y);
  for (const y of yrs) svg += `<text x="${X(y + "-01-01")}" y="${H - 6}" text-anchor="middle">${y}</text><line class="gridline" x1="${X(y + "-01-01")}" x2="${X(y + "-01-01")}" y1="${m.t}" y2="${m.t + ih}"/>`;
  svg += `<line class="baseline" x1="${m.l}" x2="${m.l + iw}" y1="${m.t + ih}" y2="${m.t + ih}"/></g>${band}`;
  svg += `<path class="series" d="${line(mr)}" stroke="var(--series-3)"/><path class="series" d="${line(ms)}" stroke="var(--series-1)"/>`;
  R.forEach((p, i) => svg += `<circle class="pt" data-k="r${i}" cx="${X(p[0])}" cy="${Y(p[1])}" r="4" fill="var(--series-3)"/>`);
  S.forEach((p, i) => svg += `<circle class="pt${p[3] ? " hi" : ""}" data-k="s${i}" cx="${X(p[0])}" cy="${Y(p[1])}" r="${p[3] ? 5.5 : 4}" fill="${p[3] ? "var(--series-2)" : "var(--series-1)"}"/>`);
  el.innerHTML = svg + "</svg>"; el.classList.add("chart");
  el.onmousemove = (e) => { const c = e.target.closest(".pt"); if (!c) return hideTip(); const k = c.dataset.k, p = (k[0] === "s" ? S : R)[+k.slice(1)];
    showTip(`<b>${k[0] === "s" ? (p[3] ? "매매 · 신고가" : "매매") : "전세"} ${won(p[1])}</b><div>${p[0]} · ${p[2] ?? "-"}층</div>`, e.pageX, e.pageY); };
  el.onmouseleave = hideTip;
}


// ------------------------------------------------------------------ 메뉴 (큰 묶음 5개 + 묶음 안 작은 탭)
const NAV_GROUPS = {
  home: [["home", "#/", "홈"], ["watch", "#/watch", "관심 목록"], ["guide", "#/guide", "기준 안내"]],
  market: [["trades", "#/trades", "실거래"], ["regions", "#/regions", "지역 지도"], ["map", "#/map", "단지 지도"], ["explore", "#/explore", "지역 탐색"], ["top", "#/top", "랭킹"], ["ranking", "#/ranking", "고점 대비 하락"]],
  apply: [["apply", "#/apply", "청약 일정·경쟁률"]],
  mine: [["money", "#/money", "자금·대출 계산"], ["rent", "#/rent", "전월세 갱신"], ["schools", "#/schools", "학교"]],
  news: [["news", "#/news", "뉴스·정책"]],
};
const PAGE_GROUP = Object.fromEntries(Object.entries(NAV_GROUPS).flatMap(([g, items]) => items.map(([p]) => [p, g])));
PAGE_GROUP.c = "market";
function setNav(page) {
  const g = PAGE_GROUP[page] || "home";
  document.querySelectorAll("#nav a").forEach(x => x.classList.toggle("on", x.dataset.group === g));
  const items = NAV_GROUPS[g];
  $("#subnav").innerHTML = items.length > 1 ? items.map(([p, href, l]) => `<a href="${href}" class="${p === page ? "on" : ""}">${l}</a>`).join("") : "";
  $("#subnav").hidden = items.length <= 1;
}


// ------------------------------------------------------------------ 앱으로 설치 (홈 화면에 추가)
let installEvt = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; showInstall(); });
function showInstall() {
  if (matchMedia("(display-mode: standalone)").matches || navigator.standalone || localStorage.getItem("installHidden")) return;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (!installEvt && !ios) return;
  let el = $("#install");
  if (!el) { el = document.createElement("div"); el.id = "install"; el.className = "install-hint"; document.body.appendChild(el); }
  el.innerHTML = `<span>${installEvt ? "이 대시보드를 앱처럼 홈 화면에 둘 수 있어요." : "Safari 아래쪽 <b>공유</b> 버튼 → <b>홈 화면에 추가</b>를 누르면 앱처럼 쓸 수 있어요."}</span>
    ${installEvt ? `<button class="btn primary" id="instGo">앱 설치</button>` : ""}<button class="btn" id="instNo">닫기</button>`;
  if ($("#instGo")) $("#instGo").onclick = async () => { installEvt.prompt(); await installEvt.userChoice; installEvt = null; el.remove(); };
  $("#instNo").onclick = () => { localStorage.setItem("installHidden", "1"); el.remove(); };
}
setTimeout(showInstall, 1500);

// ------------------------------------------------------------------ 원형 차트 (도넛)
// parts: [{ label, value, color }] — 범례에 이름과 비율을 같이 적어서 색만으로 구분하지 않게 함
function donut(title, parts, center, centerLabel, size = 132) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const r = size / 2, ir = r * 0.62, gap = parts.filter(p => p.value > 0).length > 1 ? 0.012 : 0;
  let a0 = -Math.PI / 2, segs = "";
  const arc = (a1, a2) => {
    const large = a2 - a1 > Math.PI ? 1 : 0, p = (rr, a) => [r + rr * Math.cos(a), r + rr * Math.sin(a)];
    const [x1, y1] = p(r, a1), [x2, y2] = p(r, a2), [x3, y3] = p(ir, a2), [x4, y4] = p(ir, a1);
    return `M${x1.toFixed(2)},${y1.toFixed(2)}A${r},${r} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)}L${x3.toFixed(2)},${y3.toFixed(2)}A${ir},${ir} 0 ${large} 0 ${x4.toFixed(2)},${y4.toFixed(2)}Z`;
  };
  if (!total) segs = `<circle cx="${r}" cy="${r}" r="${(r + ir) / 2}" fill="none" stroke="var(--cat-0)" stroke-width="${r - ir}"/>`;
  else for (const p of parts) {
    if (!p.value) continue;
    const da = p.value / total * Math.PI * 2;
    if (da >= Math.PI * 2 - 1e-6) segs += `<circle cx="${r}" cy="${r}" r="${(r + ir) / 2}" fill="none" stroke="${p.color}" stroke-width="${r - ir}"><title>${esc(p.label)} ${p.value.toLocaleString()}</title></circle>`;
    else segs += `<path d="${arc(a0 + gap, a0 + da - gap)}" fill="${p.color}"><title>${esc(p.label)} ${p.value.toLocaleString()} (${(p.value / total * 100).toFixed(1)}%)</title></path>`;
    a0 += da;
  }
  return `<div class="donut"><svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(title)}">${segs}
      <text x="${r}" y="${r + 2}" text-anchor="middle" class="center-v">${center}</text><text x="${r}" y="${r + 18}" text-anchor="middle" class="center-l">${centerLabel}</text></svg>
    <div><div class="d-title">${title}</div><ul>${parts.map(p => `<li><i style="background:${p.color}"></i>${esc(p.label)}<b>${total ? Math.round(p.value / total * 100) : 0}%</b></li>`).join("")}</ul></div></div>`;
}
const CAT = ["var(--cat-1)", "var(--cat-2)", "var(--cat-3)", "var(--cat-4)", "var(--cat-0)"];
function mixDonuts(T, basis) {
  const n = T.length;
  const hi = T.filter(isHigh).length, dn = T.filter(isDrop).length, first = T.filter(t => !t.prevTop).length;
  const band = (lo, hi2) => T.filter(t => t.area > lo && t.area <= hi2).length;
  const price = (lo, hi2) => T.filter(t => t.price > lo && t.price <= hi2).length;
  return `<div class="donuts">
    ${donut(`직전 최고가와 비교 (${basis})`, [{ label: "신고가", value: hi, color: CAT[0] }, { label: "직전 최고보다 낮음", value: dn, color: CAT[1] }, { label: "첫 거래·같은 값", value: Math.max(0, n - hi - dn), color: CAT[4] }], n.toLocaleString(), "거래")}
    ${donut("면적대", [{ label: "60㎡ 이하", value: band(0, 60), color: CAT[0] }, { label: "60~85㎡", value: band(60, 85), color: CAT[1] }, { label: "85~135㎡", value: band(85, 135), color: CAT[2] }, { label: "135㎡ 초과", value: band(135, 9999), color: CAT[3] }], "", "")}
    ${donut("가격대", [{ label: "6억 이하", value: price(0, 60000), color: CAT[0] }, { label: "6~10억", value: price(60000, 100000), color: CAT[1] }, { label: "10~15억", value: price(100000, 150000), color: CAT[2] }, { label: "15억 초과", value: price(150000, 1e9), color: CAT[3] }], "", "")}
  </div>`;
}
const HOUSE_ART = `<svg width="92" height="76" viewBox="0 0 92 76" aria-hidden="true">
  <circle cx="72" cy="16" r="10" fill="var(--cat-3)" opacity=".85"/>
  <path d="M6 70h80" stroke="var(--line)" stroke-width="2"/>
  <path d="M14 40 L40 18 L66 40" fill="var(--cat-1)"/>
  <rect x="20" y="38" width="40" height="32" fill="var(--surface)" stroke="var(--text)" stroke-width="1.6"/>
  <rect x="35" y="50" width="10" height="20" fill="var(--text)"/>
  <rect x="25" y="45" width="7" height="7" fill="var(--cat-3)" opacity=".7"/><rect x="48" y="45" width="7" height="7" fill="var(--cat-3)" opacity=".7"/>
  <path d="M70 70v-14M70 58c-6-2-8-8-6-12 4 1 7 5 6 12zM70 62c5-1 8-6 7-10-4 0-7 4-7 10z" fill="var(--cat-4)" stroke="var(--cat-4)" stroke-width="1.2"/>
</svg>`;
function renderGlance(el) {
  const today = new Date(LATEST.today + "T00:00:00"), d30 = ymd(new Date(today - 29 * 864e5));
  const T = TRADES.filter(t => !t.cancel && t.date >= d30);
  const hi = T.filter(isHigh).length;
  el.innerHTML = `<div class="glance-hero">${HOUSE_ART}<div><b>수도권 아파트, 최근 30일</b>
      <p>계약 ${T.length.toLocaleString()}건 중 <b style="font-size:inherit;color:var(--accent)">${T.length ? Math.round(hi / T.length * 100) : 0}%</b>가 같은 단지·면적의 최고가를 새로 썼어요. 실제 거래를 모아 센 비율이에요(통계값).</p></div></div>
    ${mixDonuts(T, "최근 30일")}`;
}

async function route() {
  hideTip();
  const h = location.hash.replace(/^#\/?/, "");
  const [page, a, b] = h.split("/");
  setNav(page || "home");
  const app = $("#app");
  try {
    if (page === "watch") await renderWatch(app);
    else if (page === "apply") await renderApply(app);
    else if (page === "news") await renderNews(app);
    else if (page === "money") await renderMoney(app, a, b);
    else if (page === "rent") await renderRent(app);
    else if (page === "top") await renderTop(app);
    else if (page === "trades") renderTrades(app, a);
    else if (page === "explore") await renderExplore(app, a);
    else if (page === "map") await renderMapPage(app, a);
    else if (page === "schools") await renderSchools(app, a);
    else if (page === "guide") renderGuide(app);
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
  setupSearch();
  renderStrip();
  loadCpi().then(route);
}).catch(() => { $("#meta").textContent = "아직 데이터가 없어요. 첫 수집이 끝나면 표시돼요."; });
