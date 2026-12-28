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

// 휴대폰 인터넷이 잠깐 끊기거나 서버가 순간 응답하지 못할 때를 위해 조금 쉬었다가 두 번 더 받아 봐요
async function fetchData(name, waits = [700, 2000]) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`data/${name}`, { cache: "no-cache" });
      if (!r.ok) throw Object.assign(new Error(`${name}: ${r.status}`), { gone: r.status === 404 });
      return await r.json();
    } catch (err) {
      if (err.gone || i >= waits.length) throw err;
      await new Promise(ok => setTimeout(ok, waits[i]));
    }
  }
}
async function load(name) {
  if (!cache[name]) {
    cache[name] = fetchData(name).catch(err => { delete cache[name]; throw err; });  // 실패를 기억해 두면 인터넷이 돌아와도 계속 오류가 보여요
  }
  return cache[name];
}
function loadScript(src) { // 큰 내용은 그 화면을 열 때만 받아요
  return cache[src] ||= new Promise((ok, no) => { const el = document.createElement("script"); el.src = src; el.onload = ok; el.onerror = () => { delete cache[src]; no(new Error(src)); }; document.head.appendChild(el); });
}
const rowsToObjs = (cols, rows) => rows.map(r => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
const regionName = (code) => LATEST.regionNames[code] || code;
const sidoOf = (code) => ({ "11": "서울", "28": "인천", "41": "경기" }[String(code).slice(0, 2)] || code);
const BUCKETS = [["", "면적 전체"], ["0-60", "60㎡ 이하"], ["60-85", "60~85㎡ (국민평형)"], ["85-135", "85~135㎡"], ["135-9999", "135㎡ 초과"]];
const inBucket = (area, b) => { if (!b) return true; const [lo, hi] = b.split("-").map(Number); return (lo === 0 ? area <= hi : area > lo && area <= hi); };

let LATEST = null, TRADES = [], CPI = null;
// latest.json은 단지·면적 정보를 한 번만 적고 거래에는 번호만 있어요. 화면에서 쓰기 좋게 합쳐요. (scripts/build.py와 짝)
function unpackLatest(d) {
  const cx = rowsToObjs(d.cxColumns, d.cx), units = rowsToObjs(d.unitColumns, d.units);
  for (const u of units) { const { cx: i, ...rest } = u; Object.assign(u, cx[i], rest); }
  return rowsToObjs(d.columns, d.trades).map(t => ({ ...units[t.unit], ...t, type: d.kinds[t.type], cancelDate: t.cancelDate || "", firstSeen: t.firstSeen || "",
    prevMax: t.prevMax || null, prevTop: t.prevTop || null }));
}
const isDirect = (t) => t.type === "직거래";
const isMarket = (t) => !t.cancel && !isDirect(t) && !t.odd; // 시세 계산에 쓰는 거래 (해제·직거래·동떨어진 거래는 빼요)
const isNew = (t) => t.firstSeen > LATEST.newSince;          // 마지막 수집에서 처음 본 거래
const newDay = () => LATEST.tradeDay === LATEST.today ? "오늘" : fmtDate(LATEST.tradeDay); // 실거래를 끝까지 받은 마지막 날
const sinceTxt = () => `${LATEST.historyFrom.slice(0, 4)}년 ${+LATEST.historyFrom.slice(4)}월 이후`;
const typeBadges = (t) => (isDirect(t) ? `<span class="badge b-direct" title="시세보다 싼 가족 간 거래가 섞여 있어 시세 계산에서는 빼요">직거래</span>` : "")
  + (t.odd ? `<span class="badge b-direct" title="앞뒤 1년 같은 면적 거래와 값이 크게 달라 시세 계산에서는 빼요">시세와 차이 큼</span>` : "");
// 휴대폰에서는 표의 한 줄을 카드 한 장으로 바꿔 보여줘요 (style.css .m-cards). 머리글을 각 칸의 이름표로 붙여요.
function cardTable(t) {
  t.classList.add("m-cards");
  const heads = [...(t.querySelector("tr")?.children || [])].map(h => h.textContent.replace("▾", "").trim());
  t.querySelectorAll("tr").forEach(tr => {
    const main = [...tr.children].findIndex(td => td.tagName === "TD" && td.querySelector(".link, a")); // 이름이 적힌 칸을 카드 제목으로
    [...tr.children].forEach((td, i) => {
      if (td.tagName !== "TD" || td.classList.contains("empty")) return;
      if (td.querySelector(":scope > .star") && !heads[i]) td.classList.add("c-star");
      else if (i === Math.max(0, main)) td.classList.add("c-main");
      else td.dataset.l = heads[i] || "";
    });
  });
}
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
    const jan = ym.endsWith("01") && (!opts.yearStep || +ym.slice(0, 4) % opts.yearStep === 0);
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
  const fresh = TRADES.filter(t => isNew(t) && !t.cancel), day = newDay();
  const late = LATEST.tradeDay === LATEST.today ? "어제 이후 새로 신고된 건" : "오늘은 아직 받지 못했어요";
  if (!tracking && homeState.view === "new") homeState.view = "all";
  app.innerHTML = `
    <section id="watchSummary"></section>
    <div id="newsBrief"></div>
    <section class="cards">
      ${card(`${day} 새로 올라온 거래`, tracking ? fresh.length.toLocaleString() : "-", tracking ? late : "첫 수집이라 내일부터 집계돼요", "new")}
      ${card(`${day} 올라온 신고가`, fresh.filter(isHigh).length.toLocaleString(), `같은 단지·면적의 ${sinceTxt()} 최고가를 넘은 거래`, "high")}
      ${card("최근 7일 거래", s.last7days.toLocaleString(), "계약일 기준, 늦게 더 늘어나요", "week")}
      <div class="card link" id="cancelCard" title="해제된 거래 목록 보기">${cardIc("cancel")}<div class="label">최근 7일 해제</div><div class="value">${s.cancelled.toLocaleString()}</div><div class="hint">계약 취소로 신고된 건 · 눌러서 목록 보기</div></div>
    </section>
    <section class="panel" id="glance"></section>
    <section class="panel" id="idxPanel"></section>
    <section class="panel">
      <div class="row" style="margin:0 0 10px"><h2 style="margin:0">어디서 많이 팔렸나</h2><span class="note">최근 30일 · 계약일 기준</span><span class="spacer"></span>
        <div class="seg" id="barTabs">${["", "서울", "경기", "인천"].map(v => `<button class="tab${v === homeState.barSido ? " on" : ""}" data-v="${v}">${v || "수도권"}</button>`).join("")}</div></div>
      <div id="bars"></div>
    </section>
    <section class="panel">
      <h2>실거래 목록</h2>
      <div class="row"><div class="seg" id="viewTabs">
        ${[["new", `${day} 새로 올라온 거래`], ["high", "신고가"], ["all", "전체"], ["cancel", "해제"]].map(([v, l]) => `<button class="tab${v === homeState.view ? " on" : ""}" data-v="${v}">${l}</button>`).join("")}
      </div></div>
      <div class="row">
        <select id="fSido"><option value="">수도권 전체</option>${["서울", "경기", "인천"].map(s => `<option${s === homeState.sido ? " selected" : ""}>${s}</option>`).join("")}</select>
        <select id="fRegion"></select>
        <select id="fArea">${BUCKETS.map(([v, l]) => `<option value="${v}"${v === homeState.area ? " selected" : ""}>${l}</option>`).join("")}</select>
        <input type="search" id="fApt" placeholder="아파트 이름 검색" value="${esc(homeState.q)}">
      </div>
      <ul class="tlist" id="tbl"></ul>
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
  const fromS = from.toISOString().slice(0, 10), bySido = {}, bySgg = {};
  const add = (o, k, t) => { (o[k] ||= []).push(t.price / (t.area / 3.3058)); };
  for (const t of TRADES) {
    if (t.cancel || t.date < fromS) continue;
    add(bySido, sidoOf(t.sgg), t);
    if (!homeState.barSido || sidoOf(t.sgg) === homeState.barSido) add(bySgg, t.sgg, t);
  }
  const medOf = (a) => { const x = [...a].sort((p, q) => p - q); return x.length ? x[Math.floor(x.length / 2)] : null; };
  const total = Object.values(bySido).reduce((n, a) => n + a.length, 0);
  if (!total) { $("#bars").innerHTML = `<div class="empty">거래가 없어요</div>`; return; }
  const SC = { "서울": "var(--cat-1)", "경기": "var(--cat-3)", "인천": "var(--cat-4)" };
  const sidos = ["서울", "경기", "인천"].filter(k => bySido[k]);
  const top = Object.entries(bySgg).sort((a, b) => b[1].length - a[1].length).slice(0, 10);
  const maxT = Math.max(1, ...top.map(r => r[1].length));
  $("#bars").innerHTML = `
    <div class="vol-share" role="img" aria-label="시도별 거래 비중">${sidos.map(k => `<div style="flex:${bySido[k].length};background:${SC[k]}" title="${k} ${bySido[k].length.toLocaleString()}건"></div>`).join("")}</div>
    <div class="vol-tiles">${sidos.map(k => `<button class="vol-tile${homeState.barSido === k ? " on" : ""}" data-v="${k}"><span class="vt-name"><i style="background:${SC[k]}"></i>${k}</span>
      <b>${bySido[k].length.toLocaleString()}<small>건</small></b><span class="vt-sub">${Math.round(bySido[k].length / total * 100)}% · 평당 중위 ${eokShort(medOf(bySido[k]))}</span></button>`).join("")}</div>
    <h3 style="margin:16px 0 8px">${homeState.barSido || "수도권"} 시군구 거래 TOP 10</h3>
    <ol class="vol-top">${top.map(([code, a], i) => `<li class="link" data-go="#/explore/${code}"><span class="vr">${i + 1}</span><span class="vn">${esc(regionName(code))}</span>
      <span class="vb"><i style="width:${a.length / maxT * 100}%"></i></span><span class="vc"><b>${a.length.toLocaleString()}</b>건</span><span class="vp">평당 ${eokShort(medOf(a))}</span></li>`).join("")}</ol>
    <p class="note">평당 중위 = 거래가 ÷ 전용면적(평)의 가운데 값. 최근 거래는 신고가 늦게 들어와(최대 30일) 앞으로 더 늘어요. 실거래 기준.</p>`;
  $("#bars").querySelectorAll(".vol-tile").forEach(b => b.onclick = () => { homeState.barSido = homeState.barSido === b.dataset.v ? "" : b.dataset.v; $("#barTabs").querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x.dataset.v === homeState.barSido)); renderBars(); });
}

function fillRegionSelect() {
  const codes = [...new Set(TRADES.filter(t => !homeState.sido || sidoOf(t.sgg) === homeState.sido).map(t => t.sgg))].sort((a, b) => regionName(a).localeCompare(regionName(b), "ko"));
  $("#fRegion").innerHTML = `<option value="">시군구 전체</option>` + codes.map(c => `<option value="${c}"${c === homeState.region ? " selected" : ""}>${esc(regionName(c))}</option>`).join("");
}

function renderTable() {
  const st = homeState;
  const rows = TRADES.filter(t => {
    if (st.view === "new" && !isNew(t)) return false;
    if (st.view === "high" && !isHigh(t)) return false;
    if (st.view === "cancel" ? !t.cancel : (t.cancel && st.view !== "all")) return false;
    if (st.sido && sidoOf(t.sgg) !== st.sido) return false;
    if (st.region && t.sgg !== st.region) return false;
    if (!inBucket(t.area, st.area)) return false;
    if (st.q && !t.apt.includes(st.q)) return false;
    return true;
  });
  if (st.view === "cancel") rows.sort((a, b) => (b.cancelDate || "").localeCompare(a.cancelDate || ""));
  const tbl = $("#tbl");
  if (!rows.length) { tbl.innerHTML = `<li class="empty">조건에 맞는 거래가 없어요</li>`; $("#more").hidden = true; return; }
  tbl.innerHTML = rows.slice(0, st.shown).map(t => {
    const d = t.prevTop ? (t.price / t.prevTop - 1) * 100 : null;
    const badges = (isHigh(t) ? `<span class="badge b-high">신고가</span>` : "") + (isNew(t) ? `<span class="badge b-new">NEW</span>` : "")
      + (t.cancel ? `<span class="badge b-cancel">해제</span>` : "") + typeBadges(t);
    const ppy = t.price / (t.area / 3.3058);
    return `<li class="trow"><div class="tr-star">${starC({ cid: t.cid, sgg: t.sgg, apt: t.apt, dong: t.dong })}</div>
      <div class="tr-main"><div class="tr-name">${cLink(t.sgg, t.cid, t.apt)}${badges}</div>
        <div class="tr-meta">${esc(regionName(t.sgg))} ${esc(t.dong)} · 전용 ${Math.round(t.area)}㎡(${pyeong(t.area)}평) · ${t.floor ?? "-"}층 · ${t.date.slice(5).replace("-", ".")}${t.cancel ? ` · 해제 ${esc(t.cancelDate || "")}` : ""}</div></div>
      <div class="tr-price"><b>${won(t.price)}</b><span>평당 ${eokShort(ppy)}${d != null && Math.abs(d) >= 0.05 ? ` · <em class="${d >= 0 ? "up" : "down"}">직전 최고 대비 ${d >= 0 ? "+" : ""}${d.toFixed(1)}%</em>` : ""}</span></div></li>`;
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
  const yoy = r.yoy != null ? ` · 같은 집끼리 비교하면 1년 전보다 ${pctHtml(r.yoy)}` : "";
  return `<div class="watch-item">${starR(code)}<div class="grow"><span class="link" data-go="#/regions/${esc(code)}">${esc(r.name)}</span>
    <div class="sub">${lf ? `${ymLabel(lf.cur[0])} 중위 평당가 ${won(lf.cur[3])} · 거래 ${lf.cur[1]}건${yoy}` : "거래 없음"}</div></div></div>`;
}

function complexLine(c, R) {
  const rows = R.filter(x => x.cid === c.cid).sort((a, b) => b.recentN - a.recentN);
  const top = rows[0];
  const sub = top ? `${top.area}㎡ 최근 ${won(top.lastPrice)} (${top.lastDate.slice(2)}) · ${top.peakDate.slice(0, 4)}년 최고 ${won(top.peak)} 대비 ${pctHtml(top.dropPct)}` : "최근 3개월 거래 없음";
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
      <p class="callout-warn note" style="padding:10px 12px;border-radius:8px"><b>꼭 알아두세요.</b> 이 저장소는 공개라서, 알림 이슈를 만들면 고른 지역과 단지, 알림 댓글을 <b>누구나 볼 수 있어요</b>. 남이 알면 안 되는 단지는 넣지 마세요. 이슈를 닫아도 내용은 남으니, 지우려면 GitHub에서 이슈를 삭제해 주세요. 알림을 만들지 않으면 관심 목록은 이 브라우저에만 있어요.</p>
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
      <p class="note" style="margin-top:-6px">같은 단지·같은 전용면적의 <b>${sinceTxt()}</b> 최고가와 최근 3개월 거래 중위가를 비교해요. 그 전(2021년 등)의 더 높은 값은 들어 있지 않아요. 직거래와 시세에서 크게 벗어난 거래는 뺐어요. 거래가 적은 단지는 한 건에 크게 흔들리니 '최근 거래 수'를 함께 보세요.</p>
      <div class="row">
        <select id="rSido"><option value="">수도권 전체</option>${["서울", "경기", "인천"].map(s => `<option${s === st.sido ? " selected" : ""}>${s}</option>`).join("")}</select>
        <select id="rRegion"></select>
        <select id="rArea">${BUCKETS.map(([v, l]) => `<option value="${v}"${v === st.area ? " selected" : ""}>${l}</option>`).join("")}</select>
        <select id="rMin">${[1, 2, 3, 5].map(v => `<option value="${v}"${v === st.minN ? " selected" : ""}>최근 거래 ${v}건 이상</option>`).join("")}</select>
        <input type="search" id="rQ" placeholder="단지 검색" value="${esc(st.q)}">
        <select id="rSort">${[["drop", "많이 내린 순"], ["rise", "덜 내린 순"], ["peak", "최고가 높은 순"], ["n", "최근 거래 많은 순"]].map(([v, l]) => `<option value="${v}"${v === st.sort ? " selected" : ""}>${l}</option>`).join("")}</select>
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
    $("#rTbl").innerHTML = rows.length ? `<tr><th></th><th>단지</th><th>지역</th><th class="num">전용 (전용평)</th>${th("peak", "최고가 (시점)")}<th class="num">최근 3개월 중위가</th>${th("drop", "최고점 대비")}${th("n", "최근 거래 수")}<th class="num">마지막 거래</th></tr>` +
      rows.slice(0, st.shown).map(x => `<tr><td>${starC({ cid: x.cid, sgg: x.sgg, apt: x.apt, dong: x.dong })}</td><td>${cLink(x.sgg, x.cid, x.apt)}</td><td>${esc(regionName(x.sgg))} ${esc(x.dong)}</td>
        <td class="num">${x.area}㎡ (${pyeong(x.area)}평)</td><td class="num">${won(x.peak)} <span class="note">${x.peakDate.slice(2, 7)}</span></td><td class="num"><b>${won(x.recentMedian)}</b></td>
        <td class="num">${pctHtml(x.dropPct)}</td><td class="num">${x.recentN}</td><td class="num">${won(x.lastPrice)} <span class="note">${x.lastDate.slice(5)}</span></td></tr>`).join("")
      : `<tr><td class="empty">조건에 맞는 단지가 없어요</td></tr>`;
    cardTable($("#rTbl")); $("#rSort").value = st.sort;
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
  $("#rSort").onchange = (e) => { st.sort = e.target.value; reset(); };
  $("#rWatch").onchange = (e) => { st.onlyWatch = e.target.checked; reset(); };
  $("#rTbl").onclick = (e) => { const t = e.target.closest("[data-sort]"); if (!t) return; st.sort = st.sort === "drop" && t.dataset.sort === "drop" ? "rise" : t.dataset.sort; reset(); };
  $("#rMore").onclick = () => { st.shown += 100; draw(); };
}

// ------------------------------------------------------------------ 화면: 지역 시세 (지도 + 비교 추이)

const regState = { zoom: "수도권", metric: "chg", area: "전체", sel: null, picked: null, tMetric: "idx", range: 60, period: "30" };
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
        <label class="note reg-toggle"><input type="checkbox" id="regOn"${st.regOn ? " checked" : ""}> 토허구역 빗금 표시</label>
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
        ${seg("tMetric", [["idx", "가격지수"], ["ppy", "중위 평당가"], ["price", "중위 거래가"], ["n", "거래량"]], st.tMetric)}
        ${seg("range", [[12, "1년"], [36, "3년"], [60, "5년"]], st.range)}
        ${CPI ? `<label class="note"><input type="checkbox" id="realChk"${st.real ? " checked" : ""}> 물가 반영</label>` : ""}
      </div>
      <div class="row"><div class="chips" id="chips"></div><select id="addR"><option value="">지역 추가 (최대 3곳)…</option></select></div>
      <div id="trend"></div>
      <p class="note" id="trendNote"></p>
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
    if (st.regOn) {
      const today = ymd(new Date());
      svg += `<defs><pattern id="regHatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="var(--text)" stroke-width="1.6" opacity=".55"/></pattern></defs>`;
      for (const c of codes) if (inZoom(c) && regZones("toheo", c, today).length) svg += `<path d="${map.regions[c].d}" fill="url(#regHatch)" style="pointer-events:none"/>`;
    }
    for (const [s, d] of Object.entries(map.sido)) svg += `<path class="sido" d="${d}"/>`;
    {
      // 글자는 화면에서 11px보다 작아지지 않게 하고, 자리가 없어 겹치는 이름은 빼요 (누르면 볼 수 있어요)
      const zoomed = st.zoom !== "수도권", wide = $("#map").clientWidth || 600, fs = 11 / Math.min(wide / vb[2], 680 / vb[3]), boxes = []; // 680 = style.css의 지도 최대 높이
      const showVal = DIVERGING(st.metric) || ["hi", "jr"].includes(st.metric);
      const order = codes.filter(inZoom).sort((a, b) => (b === st.sel) - (a === st.sel));
      for (const c of order) {
        const [x, y] = map.regions[c].c, v = regionValue(reg, c, st.metric, st.area);
        const nm = zoomed ? regionName(c).replace(/^\S+시 /, "") : "", val = showVal && v != null ? fmtMetric(st.metric, v) : "";
        if (!nm && !val) continue;
        const w = Math.max(nm.length * fs * 0.95, val.length * fs * 0.6) / 2, up = nm && val ? fs * 1.05 : fs * 0.55, dn = nm && val ? fs * 1.2 : fs * 0.55;
        const box = [x - w, y - up, x + w, y + dn];
        if (boxes.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
        boxes.push(box);
        const sw = `font-size:${fs.toFixed(1)}px;stroke-width:${(fs * 0.22).toFixed(2)}px`;
        if (nm) svg += `<text class="lbl" x="${x}" y="${val ? y - fs * 0.15 : y + fs * 0.35}" style="${sw}">${esc(nm)}</text>`;
        if (val) svg += `<text class="lbl val" x="${x}" y="${nm ? y + fs * 1.05 : y + fs * 0.35}" style="${sw}">${val}</text>`;
      }
    }
    // 선택한 지역 테두리가 위로 오게
    if (st.sel && map.regions[st.sel]) svg += `<path class="rg sel" d="${map.regions[st.sel].d}" fill="none" style="pointer-events:none"/>`;
    $("#map").innerHTML = svg + "</svg>";
    const vm = reg.volMonths || [[], []];
    const pd = st.period === "30" ? "최근 30일" : "최근 3개월", pv = st.period === "30" ? "직전 30일" : "직전 3개월";
    $("#mapNote").innerHTML = st.metric === "chg" ? `가격 변화: ${pd}(계약일 기준) 중위가를 ${pv}와 비교해요. 같은 단지·같은 면적이 두 기간에 모두 거래된 경우만 짝지어 비교하고, 비교쌍이 5개 미만이면 비워요. 실제 거래가가 아닌 통계값이에요.`
      : st.metric === "hi" ? `신고가 건수: ${pd} 거래 중 같은 단지·같은 면적의 이전 최고가(${sinceTxt()} 거래 안)를 넘은 거래 수예요.`
      : st.metric === "vn" ? `거래량 변화: ${pd} 거래 수를 ${pv}와 비교해요. 최근 거래는 신고가 늦게 들어와서 처음엔 적게 보이다가 늘어나요.`
      : st.metric === "jr" ? `전세가율: 최근 6개월 같은 단지·같은 면적의 전세 중위 보증금 ÷ 매매 중위가예요. 매매와 전세가 모두 있는 단지가 5곳 이상인 지역만 보여줘요.${LATEST.rentMonths ? "" : " 전세 자료를 모으는 중이라 아직 비어 있어요."}`
      : st.metric === "vol"
      ? `거래량 변화는 ${vm[0].map(ymLabel).join("·")} 거래 수를 1년 전 ${vm[1].map(ymLabel).join("·")}와 비교해요. 이번 달은 신고가 다 들어오지 않아 뺐어요. 글자가 겹치는 곳은 빼 두었으니 지역을 누르거나 '서울'을 눌러 보세요.`
      : st.metric === "yoy" ? "가격 1년 변화는 같은 단지·같은 면적끼리 비교한 실거래 가격지수의 최근 3개월 평균을 1년 전 같은 3개월과 비교한 통계값이에요. 글자가 겹치는 곳은 빼 두었어요."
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
      <h3>${reg.idx?.[code] ? "가격지수 추이 (같은 집끼리 비교)" : "중위 평당가 추이"}</h3>
      <div id="sideChart"></div>
      <div class="note" id="sideIdx"></div>
      <p class="note">물가 반영: 소비자물가지수로 예전 가격을 지금 돈 가치로 바꾼 값이에요. 주황선이 내려가면 물가를 감안하면 실제로 싸진 거예요.</p>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="toCompare">비교 추이에 추가</button>
        <button class="btn" id="toRank">이 지역 하락률 순위</button>
        <a class="btn" href="#/schools/${esc(code)}">이 지역 학교</a>
      </div>`;
    if (r) {
      const im = {}, hasIdx = !!reg.idx?.[code]; // 지수가 있으면 지수를, 거래가 적은 곳은 중위 평당가를
      for (const [ym, v] of reg.idx?.[code] || []) im[ym] = v;
      const fmt = hasIdx ? (v) => v.toFixed(1) : won;
      const nominal = r.m.map(x => hasIdx ? im[x[0]] ?? null : x[1] >= 3 ? x[3] : null);
      const series = [{ name: "실제 가격", color: "var(--series-1)", values: nominal }];
      if (CPI) series.push({ name: "물가 반영", color: "var(--series-2)", values: nominal.map((v, i) => real(reg.months[i], v)) });
      lineChart($("#sideChart"), {
        xs: reg.months, height: 190, yFmt: hasIdx ? (v) => v.toFixed(0) : eokShort, label: hasIdx ? "가격지수 추이" : "중위 평당가 추이", series, connectGaps: hasIdx,
        tipRows: (i) => r.m[i] ? `${nominal[i] != null ? `<div>${hasIdx ? "가격지수" : "중위 평당가"} ${fmt(nominal[i])}</div>` : ""}${CPI && nominal[i] ? `<div>물가 반영 ${fmt(series[1].values[i])}</div>` : ""}${r.m[i][3] ? `<div class="note">중위 평당가 ${won(r.m[i][3])}</div>` : ""}<div class="note">거래 ${r.m[i][1]}건</div>` : "",
      });
      const idx = reg.idx?.[code];
      if (idx && idx.length > 1) { const a = idx.at(-1), b = idx.at(-2); $("#sideIdx").innerHTML = `실거래 지수 ${ymLabel(a[0])} ${pctHtml((a[1] / b[1] - 1) * 100)} (직전 비교 달보다, 단지·면적 ${a[2]}곳 비교). 첫 달 = 100이에요.`; }
    }
    $("#clearSel").onclick = () => { st.sel = null; drawMap(); drawSide(); };
    $("#toCompare").onclick = () => { if (!st.picked.includes(code)) st.picked = [...st.picked.filter(x => x !== "수도권" || st.picked.length > 1), code].slice(-3); drawTrend(); $("#trend").scrollIntoView({ behavior: "smooth", block: "center" }); };
    $("#toRank").onclick = () => { rankState.sido = sidoOf(code); rankState.region = code; location.hash = "#/ranking"; };
  }

  function drawTrend() {
    const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];
    $("#chips").innerHTML = st.picked.map((c, i) => `<span class="chip"><i style="background:${COLORS[i]}"></i>${esc(reg.regions[c]?.name || c)}<button data-rm="${esc(c)}" title="빼기">×</button></span>`).join("");
    const xs = reg.months.slice(-st.range), cut = (m) => m.slice(-st.range);
    const byIdx = st.tMetric === "idx";
    $("#trendNote").textContent = byIdx ? "가격지수: 같은 단지·같은 면적끼리만 비교해 만든 통계값이에요. 화면에 보이는 첫 달을 100으로 맞췄어요. 거래가 적은 지역은 선이 비거나 출렁일 수 있고, 마지막 달은 신고가 덜 들어와서 나중에 바뀔 수 있어요."
      : st.tMetric === "n" ? "가장 최근 달은 신고가 다 들어오지 않아 거래량이 적게 보여요."
      : "중위값은 그 달에 어떤 집이 많이 팔렸는지에 따라서도 움직여요. 비싼 집이 덜 팔리면 집값이 그대로여도 내려가 보이니, 오르내림은 '가격지수'로 보세요.";
    const pick = { ppy: (r) => r[3], price: (r) => r[2], n: (r) => r[1] }[st.tMetric];
    const conv = (r, v) => st.real && st.tMetric !== "n" ? real(r[0], v) : v;
    const idxOf = (c) => { const m = Object.fromEntries((reg.idx?.[c] || []).map(x => [x[0], st.real ? real(x[0], x[1]) : x[1]])), b = m[xs.find(y => m[y] != null)]; return xs.map(y => m[y] != null ? m[y] / b * 100 : null); };
    const series = st.picked.map((c, i) => ({ name: reg.regions[c]?.name || c, color: COLORS[i], values: byIdx ? idxOf(c) : cut(reg.regions[c]?.m || []).map(r => (st.tMetric !== "n" && r[1] < 3) ? null : conv(r, pick(r))) }));
    lineChart($("#trend"), {
      xs, series, connectGaps: byIdx, zeroBase: st.tMetric === "n", label: "지역 비교 추이", yFmt: byIdx ? (v) => v.toFixed(0) : st.tMetric === "n" ? (v) => v.toLocaleString() : eokShort,
      tipRows: (i) => byIdx ? series.map(s => s.values[i] == null ? "" : `<div><span class="k" style="background:${s.color}"></span>${esc(s.name)}: ${s.values[i].toFixed(1)}</div>`).join("") : st.picked.map((c, k) => { const r = cut(reg.regions[c]?.m || [])[i]; return r ? `<div><span class="k" style="background:${COLORS[k]}"></span>${esc(series[k].name)}: ${st.tMetric === "n" ? r[1] + "건" : (series[k].values[i] == null ? "-" : won(series[k].values[i])) + ` <span class="note">(${r[1]}건${st.real ? ", 물가 반영" : ""})</span>`}</div>` : ""; }).join(""),
    });
  }

  drawMap(); drawSide(); drawTrend();
  const segClick = (id, fn) => { $(id).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $(id).querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); fn(b.dataset.v); }; };
  segClick("#mMetric", (v) => { st.metric = v; $("#mMore").value = ""; drawMap(); drawSide(); });
  $("#mMore").onchange = (e) => { if (!e.target.value) return; st.metric = e.target.value; $("#mMetric").querySelectorAll("button").forEach(x => x.classList.remove("on")); drawMap(); drawSide(); };
  segClick("#mPeriod", (v) => { st.period = v; drawMap(); drawSide(); });
  segClick("#zoom", (v) => { st.zoom = v; if (st.sel && !inZoom(st.sel)) st.sel = null; drawMap(); drawSide(); });
  $("#regOn").onchange = (e) => { st.regOn = e.target.checked; drawMap(); };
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
        return `<tr><td>전용 ${t.excl}㎡ (${pyeong(t.excl)}평) <span class="note">${esc(String(t.type).trim().replace(/^0+/, ""))}</span></td><td class="num">${t.supply ?? ""}</td><td class="num"><b>${t.price ? won(t.price) : "-"}</b></td>
        <td class="num">${t.ppy ? won(t.ppy) : "-"}</td><td class="num">${t.ppy && newPpy ? pctHtml((t.ppy / newPpy - 1) * 100) : "-"}</td>
        ${hasComp ? `<td class="num">${rt ? (rt.short ? `<span class="down">${rt.text}</span>` : rt.text) : "-"}</td><td class="num">${mn != null ? `<b class="score-pill">${sc.min}</b> / ${sc.avg ?? "-"} / ${sc.max ?? "-"} ${ok}` : "-"}</td>` : ""}</tr>`;
      }).join("") + `</table></div>`;
  };
  const cardTypes = () => $("#notices").querySelectorAll("table").forEach(cardTable);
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
    cardTypes();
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
    cardTable($("#scoreTbl"));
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

// ------------------------------------------------------------------ 화면: 공공 전세·임대 (LH·SH·GH·HUG)

const publicState = { mine: false, group: "", status: "open", sido: "", org: "" };
const PUBLIC_GROUPS = { jeonse: "전세형", rent: "월세형 임대", sale: "공공분양" };
const PUBLIC_LINKS = [
  ["SH 공고 목록", "https://www.i-sh.co.kr/main/lay2/program/S1T294C297/www/brd/m_247/list.do?multi_itm_seq=2", "미리내집·장기전세·매입임대 (서울)"],
  ["SH 장기전세 공급 계획", "https://www.i-sh.co.kr/main/lay2/S1T243C1043/contents.do", "앞으로 나올 단지"],
  ["HUG 든든전세 공지", "https://www.khug.or.kr/jeonse/web/s07/s070301.jsp", "HUG가 직접 모집하는 든든전세"],
  ["LH 청약플러스", "https://apply.lh.or.kr", "LH 공고문·신청"],
  ["GH 청약센터", "https://apply.gh.or.kr", "경기주택도시공사 공고·신청"],
  ["마이홈포털", "https://www.myhome.go.kr", "전국 공공주택 공고·자가진단"],
];
const PUBLIC_KINDS = [
  ["든든전세", "HUG나 LH가 빌라·오피스텔 같은 집을 확보해 전세로 빌려줘요. 집주인이 공공기관이라 보증금을 떼일 걱정이 적어요."],
  ["미리내집", "서울시와 SH가 무주택 신혼부부(결혼 예정 포함)에게 주변보다 싼 전세로 빌려줘요. 공고에서는 '장기전세주택2'라고도 불러요."],
  ["장기전세", "SH 등이 주변 시세보다 싸게 오래 빌려주는 전세예요. 신혼부부가 아니어도 신청할 수 있는 공고가 있어요."],
  ["전세임대", "내가 살 집을 직접 찾으면, LH가 집주인과 전세 계약을 맺고 나에게 다시 빌려줘요."],
  ["행복주택·국민임대·통합공공임대", "보증금과 월세를 함께 내는 공공임대예요. 보증금을 올리고 월세를 낮출 수 있는 곳이 많아요."],
  ["공공분양·신혼희망타운", "빌리는 게 아니라 사는 집이에요. 청약홈 공고와 겹칠 수 있어요."],
];
// LH 상세정보의 접수 일시("2027.01.04 10:00 ~ 2027.01.04 17:00")를 [시작일, 마감일]로 바꿔요
const publicSpans = (n) => (n.detail?.times || []).map(([, t]) => (t.match(/\d{4}\.\d{2}\.\d{2}/g) || []).map(d => d.replace(/\./g, "-"))).filter(x => x.length === 2);
// 앞으로 접수가 시작되는 가장 가까운 날
const publicNext = (n, today) => [...publicSpans(n).map(x => x[0]), n.begin].filter(d => d && d > today).sort()[0];
// 1년쯤 떨어진 날짜는 올해로 오해하지 않게 연도까지 보여 줘요
const publicDay = (d, today) => Math.abs(new Date(d) - new Date(today)) > 300 * 864e5 ? `${d.slice(0, 4)}.${fmtDate(d)}` : fmtDate(d);
function publicStatus(n, today) {
  if (n.end && today > n.end) return "past";
  // 사전청약자 접수처럼 앞 접수가 끝나고 다음 접수를 기다리는 중이면 '접수 예정'이에요
  const spans = publicSpans(n);
  if (spans.length && !spans.some(([a, b]) => a <= today && today <= b) && spans.some(([a]) => a > today)) return "soon";
  if (/마감|발표|완료/.test(n.state || "") && !(n.end && today <= n.end)) return "past";
  if (n.begin && today < n.begin) return "soon";
  if (n.begin || /접수중/.test(n.state || "")) return "open";
  return "notice";  // 접수 시작일을 모르는 공고
}
const PUBLIC_STATUS = { ...STATUS_NAME, notice: "공고 중", past: "마감" };
const safeUrl = (u) => /^https?:\/\//.test(u || "") ? u : null;
const wonRaw = (v) => v ? won(Math.round(v / 1e4)) : "-";  // 원 → 만원
const inSido = (n, sido) => !sido || (n.region || "").includes(sido) || /전국|수도권/.test(n.region || "") || (n.name || "").includes(sido);

// 공고별 요약이 없을 때: 그 유형의 대표 기준을 보여줘요
function typeElig(n) {
  if (SPECIAL_NOTICE.test(n.name)) return `<div class="pub-elig"><b>신청 자격</b><div class="note">${/완화/.test(n.name) ? "소득·자산 같은 자격을 평소보다 풀어 준 공고예요." : "대상이 따로 정해진 공고예요."} 공고문에서 조건을 확인하세요.</div></div>`;
  const ps = noticeKinds(n) || [];
  return `<div class="pub-elig"><b>신청 자격</b>${ps.length ? `<ul>${ps.map(p => `<li>${ps.length > 1 ? `<b>${esc(p.name)}</b> · ` : ""}${esc(p.who)}<br><span class="note">${esc(p.money)}</span></li>`).join("")}</ul><div class="note">이 유형의 대표 기준이에요. 이 공고만의 조건은 공고문에서 확인하세요.</div>` : `<div class="note">공고마다 조건이 달라요. 공고문에서 확인하세요.</div>`}</div>`;
}
const EligMe = {
  get() { try { return JSON.parse(localStorage.getItem("elig-v1")); } catch { return null; } },
  save(v) { localStorage.setItem("elig-v1", JSON.stringify(v)); },
  full() { return { age: 32, marry: "single", size: 1, income: null, dual: false, asset: null, car: null, kids: 0, kid6: 0, kid2023: 0, baby: false, seoul: false, owner: false, owned5: false, ...(this.get() || {}) }; },
};
const ELIG_LABEL = { ok: ["기준 안", "b-ok"], ask: ["확인 필요", "b-ask"], no: ["기준 밖", "b-no"] };
function renderElig(el, count, onChange) {  // count: 신청해 볼 만한 공고 수, onChange: 조건이 바뀌면 목록도 다시 그려요
  const m = EligMe.full(), saved = !!EligMe.get();
  const num = (k, label, unit, hint, step = 1) => `<label class="f"><span>${label}</span><span class="inp"><input type="number" data-k="${k}" value="${m[k] ?? ""}" min="0" step="${step}"><em>${unit}</em></span>${hint ? `<small>${hint}</small>` : ""}</label>`;
  const chk = (k, label) => `<label class="f chk"><input type="checkbox" data-k="${k}"${m[k] ? " checked" : ""}> ${label}</label>`;
  el.innerHTML = `<h2>나는 어디에 신청할 수 있을까?</h2>
    <p class="note" style="margin-top:-6px">조건을 넣으면 유형별 대표 기준(${ELIG_AS_OF} 확인)과 비교해요. 입력한 값은 이 브라우저에만 저장돼요.</p>
    <div class="pub-form">
      ${num("age", "나이", "만 세")}
      <label class="f"><span>혼인</span><select data-k="marry">${[["single", "미혼"], ["engaged", "결혼 예정"], ["new", "혼인 7년 이내"], ["old", "혼인 7년 넘음"]].map(([v, l]) => `<option value="${v}"${m.marry === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      ${num("size", "가구원 수", "명", "예비부부는 결혼 뒤 기준")}
      ${num("income", "월소득 (세전, 가구 합계)", "만원", "", 10)}
      ${num("asset", "총자산 (빚을 뺀 금액)", "만원", "부동산·예금·차 포함", 100)}
      ${num("car", "자동차 값", "만원", "", 100)}
      ${num("kids", "미성년 자녀", "명")}
      ${num("kid6", "그중 6세 이하", "명")}
      ${num("kid2023", "그중 2023.3.28 이후 출생", "명", "태아 포함")}
    </div>
    <div class="pub-checks">${chk("seoul", "서울에 살아요")}${chk("dual", "부부가 둘 다 소득이 있어요")}${chk("baby", "2년 안에 아이를 낳았어요")}${chk("owner", "나나 가족(세대원)이 집을 갖고 있어요")}${chk("owned5", "최근 5년 안에 집을 가진 적이 있어요")}</div>
    <div id="eFit"></div>
    <h3 class="pub-sub">유형별로 보기</h3>
    <div id="eRes"></div>
    <p class="note">'기준 안'이어도 당첨 순위와 세부 조건은 공고마다 달라요. 소득은 건강보험·국세청 자료로 다시 확인하니, 신청 전에 공고문을 꼭 보세요. 영구임대·일반 매입임대(수급자·차상위 등)와 공공분양은 조건이 복잡해서 넣지 않았어요.</p>`;
  const LABEL = ELIG_LABEL;
  const draw = () => {
    $("#eFit").innerHTML = EligMe.get() ? `<div class="pub-fitbar"><span>지금 신청해 볼 만한 공고 <b>${count()}건</b></span><button type="button">공고 보기</button></div>` : "";
    if (EligMe.get()) $("#eFit button").onclick = () => { Object.assign(publicState, { mine: true, group: "", sido: "", org: "", status: "open" }); renderPublic($("#app")).then(() => $("#pMine")?.scrollIntoView({ block: "center" })); };
    const rows = ELIG.map(p => ({ p, r: checkElig(p, m) })).sort((a, b) => ["ok", "ask", "no"].indexOf(a.r.v) - ["ok", "ask", "no"].indexOf(b.r.v));
    $("#eRes").innerHTML = rows.map(({ p, r }) => `<details class="notice"><summary><div class="n-main"><div class="n-title">${saved || EligMe.get() ? `<span class="badge ${LABEL[r.v][1]}">${LABEL[r.v][0]}</span>` : ""}<b>${esc(p.name)}</b><span class="note">${PUBLIC_GROUPS[p.group]}</span></div>
      <div class="note">${esc(EligMe.get() && r.why.length ? r.why.join(" · ") : p.who)}</div></div></summary>
      <div class="n-body"><ul class="elig-ul"><li><b>대상</b> ${esc(p.who)}</li><li><b>소득·자산</b> ${esc(p.money)}</li><li><b>거주</b> ${esc(p.stay)}</li></ul><div class="note">출처: <a href="${esc(p.src[1])}" target="_blank" rel="noopener">${esc(p.src[0])}</a></div></div></details>`).join("");
  };
  el.querySelectorAll("[data-k]").forEach(x => x.addEventListener("input", () => {
    const k = x.dataset.k;
    m[k] = x.type === "checkbox" ? x.checked : k === "marry" ? x.value : x.value === "" ? (["income", "asset", "car"].includes(k) ? null : 0) : Math.max(0, +x.value || 0);
    EligMe.save(m); onChange(); draw();
  }));
  draw();
}

async function renderPublic(app) {
  app.innerHTML = `<section class="panel"><div class="empty">불러오는 중…</div></section>`;
  const [data, notes] = await Promise.all([load("public.json"), fetch("public-notes.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null).catch(() => null)]);
  const today = LATEST.today, st = publicState, S = data.sources || {};
  // 공고를 직접 읽고 정리한 것(public-notes.json): API에 없는 SH·HUG 공고를 더하고, LH 공고에는 자격 요약을 붙여요
  const all = [...(notes?.notices || []).map(n => ({ homes: [], ...n, read: true })), ...(data.notices || []).map(n => notes?.elig?.[n.id] ? { ...n, elig: notes.elig[n.id].items, eligFrom: notes.elig[n.id], ask: notes.elig[n.id].ask } : n)];
  const seg = (id, items, cur) => `<div class="seg" id="${id}">${items.map(([v, l]) => `<button class="${v === cur ? "on" : ""}" data-v="${esc(v)}">${esc(l)}</button>`).join("")}</div>`;
  const orgs = [...new Set(all.map(n => n.org))].sort();
  if (st.org && !orgs.includes(st.org)) st.org = "";
  const srcNote = [["lh", "LH"], ["myhome", "마이홈"]].map(([k, l]) => {
    const s = S[k] || {};
    if (s.status === "ok") return `${l} ${s.updatedAt} 수집`;
    if (s.status === "noaccess") return `${l}: 공공데이터포털 활용신청 전이거나 승인 대기 중이에요`;
    if (s.status === "error") return `${l}: 마지막 수집 실패${s.updatedAt ? ` (${s.updatedAt} 자료)` : ""}`;
    return `${l}: 아직 수집 전이에요`;
  }).join(" · ");

  app.innerHTML = `
    <div class="row">
      ${seg("pSido", [["", "수도권"], ["서울", "서울"], ["경기", "경기"], ["인천", "인천"]], st.sido)}
      ${orgs.length > 1 ? seg("pOrg", [["", "모든 기관"], ...orgs.map(o => [o, o])], st.org) : ""}
    </div>
    <section class="panel">
      <div class="row">${seg("pGroup", [["", "전체"], ...Object.entries(PUBLIC_GROUPS)], st.group)}<span class="spacer"></span><div id="pStatusBox"></div></div>
      <div id="pMine"></div>
      <div id="pList"></div>
      <p class="note">${srcNote}. 자격·보증금·일정은 바뀔 수 있으니 신청 전에 꼭 공고문을 확인하세요.</p>
    </section>
    <section class="panel" id="pElig"></section>
    <section class="panel">
      <h2>SH 미리내집·HUG 든든전세 소식</h2>
      <p class="note" style="margin-top:-6px">SH와 HUG는 공고 목록을 주는 공식 API를 찾지 못해서, 위 목록에는 직접 읽고 정리한 공고만 넣고 나머지는 모집 기사로 알려 드려요. 기사는 공고보다 늦거나 빠질 수 있으니 아래 공식 페이지도 함께 확인하세요.</p>
      <div class="pub-links">${PUBLIC_LINKS.map(([t, u, d]) => `<a href="${u}" target="_blank" rel="noopener"><b>${t}</b><span>${d}</span></a>`).join("")}</div>
      <div id="pNews"></div>
      <p class="note">출처: Google 뉴스 검색${S.news?.updatedAt ? ` · ${S.news.updatedAt} 수집` : ""}</p>
    </section>
    <section class="panel"><h2>이름이 헷갈릴 때</h2><dl class="pub-kinds">${PUBLIC_KINDS.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join("")}</dl>
      <p class="note">소득·자산·나이 조건은 공고마다 달라요.</p></section>`;

  const base = () => all.filter(n => inSido(n, st.sido) && (!st.org || n.org === st.org) && (!st.group || n.group === st.group));
  const draw = () => {
    const me = EligMe.get() && EligMe.full(), fits = (n) => !me || checkNotice(n, me).v !== "no";
    const open = base().filter(n => publicStatus(n, today) !== "past"), cnt = (v) => open.filter(n => checkNotice(n, me).v === v).length;
    if (!me) st.mine = false;
    $("#pMine").innerHTML = me ? `<label class="pub-mine"><input type="checkbox"${st.mine ? " checked" : ""}><span>신청해 볼 만한 공고만 보기<br><span class="note">기준 안 ${cnt("ok")}건 · 확인 필요 ${cnt("ask")}건</span></span></label>`
      : `<button class="pub-mine" type="button">내 조건을 넣으면 신청해 볼 만한 공고만 골라 드려요</button>`;
    $("#pMine .pub-mine").onclick = me ? null : () => $("#pElig").scrollIntoView({ behavior: "smooth" });
    if (me) $("#pMine input").onchange = (e) => { st.mine = e.target.checked; draw(); };
    const rows = base().filter(n => !st.mine || fits(n)), isPast = (n) => publicStatus(n, today) === "past";
    const past = rows.filter(isPast), live = rows.filter(n => !isPast(n));
    $("#pStatusBox").innerHTML = seg("pStatus", [["open", `진행 중 ${live.length}`], ["past", `최근 마감 ${past.length}`]], st.status);
    $("#pStatus").onclick = (e) => { const b = e.target.closest("button"); if (b) { st.status = b.dataset.v; draw(); } };
    const list = st.status === "past" ? past.sort((a, b) => (b.end || b.notice || "").localeCompare(a.end || a.notice || ""))
      : live.sort((a, b) => (st.mine ? (checkNotice(a, me).v === "ok" ? 0 : 1) - (checkNotice(b, me).v === "ok" ? 0 : 1) : 0) || (a.end || "9").localeCompare(b.end || "9"));  // 마감이 가까운 것부터, 골라 볼 때는 '기준 안'을 먼저
    $("#pList").innerHTML = list.length ? list.map(n => {
      const s = publicStatus(n, today), url = safeUrl(n.url);
      const left = s !== "past" && n.end ? Math.round((new Date(n.end) - new Date(today)) / 864e5) : null;
      const dep = n.homes.map(h => h.deposit).filter(Boolean);
      const steps = [["모집공고", n.notice], ["접수 시작", n.begin], ["접수 마감", n.end], ["당첨 발표", n.winner]].filter(([, v]) => v)
        .map(([l, v]) => `<div class="step ${v < today ? "done" : v === today ? "now" : ""}"><div class="k">${l}</div><div class="v">${publicDay(v, today)}</div></div>`).join("");
      const homes = n.homes.filter(h => h.name || h.addr);
      const r = me && s !== "past" ? checkNotice(n, me) : null;
      return `<details class="notice"><summary>
          <div class="n-main"><div class="n-title"><span class="status s-${s}">${PUBLIC_STATUS[s]}</span><b>${esc(n.name)}</b><span class="badge b-new">${esc(n.program)}</span>${r ? `<span class="badge ${ELIG_LABEL[r.v][1]}">${ELIG_LABEL[r.v][0]}</span>` : ""}</div>
            <div class="note">${esc(n.org)} · ${esc(n.region || "")}${n.households ? ` · ${n.households.toLocaleString()}호` : ""}${s === "soon" && publicNext(n, today) ? ` · 접수 <b>${publicDay(publicNext(n, today), today)}부터</b>` : ""}${n.end ? ` · 마감 <b class="next">${publicDay(n.end, today)}${left != null && left <= 14 ? (left === 0 ? " 오늘" : ` ${left}일 남음`) : ""}</b>` : ""}</div></div>
          ${dep.length ? `<div class="n-facts"><div><span>보증금</span><b>${wonRaw(Math.min(...dep))}${Math.max(...dep) !== Math.min(...dep) ? "~" : ""}</b></div></div>` : ""}
        </summary><div class="n-body">
          <div class="timeline">${steps}</div>
          ${r ? `<div class="pub-fit f-${r.v}"><b>내 조건과 비교: ${ELIG_LABEL[r.v][0]}</b>${r.why.length ? `<ul>${r.why.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : " · 넣은 조건은 모두 대표 기준 안이에요"}</div>` : ""}
          ${n.elig ? `<div class="pub-elig"><b>신청 자격</b><ul>${n.elig.map(x => `<li>${esc(x)}</li>`).join("")}</ul>${n.eligFrom ? `<div class="note">정리에 쓴 자료: ${safeUrl(n.eligFrom.url) ? `<a href="${esc(n.eligFrom.url)}" target="_blank" rel="noopener">${esc(n.eligFrom.from)}</a>` : esc(n.eligFrom.from)}${n.eligFrom.original ? "" : `. 공고문 원문과는 아직 대조하지 못했으니 신청 전에 ${n.detail?.pdf ? "공고문 PDF로" : "공고문을"} 확인하세요.`}</div>` : ""}</div>` : typeElig(n)}
          ${n.detail?.times?.length ? `<details class="pub-more"><summary>접수 일시 자세히</summary><ul>${n.detail.times.map(([w, t]) => `<li>${w ? `<b>${esc(w)}</b> ` : ""}${esc(t)}</li>`).join("")}</ul></details>` : ""}
          ${n.detail?.info ? `<details class="pub-more"><summary>LH가 적은 안내사항</summary><div class="note" style="white-space:pre-line">${esc(n.detail.info)}</div></details>` : ""}
          ${homes.length ? `<div class="tbl-wrap"><table><tr><th>단지·주소</th><th class="num">공급</th>${n.group === "sale" ? `<th class="num">분양가</th>` : `<th class="num">보증금</th><th class="num">월세</th>`}</tr>${homes.slice(0, 50).map(h =>
            `<tr><td>${esc(h.name || "")} <span class="note">${esc(h.addr || "")}</span></td><td class="num">${h.count ? `${h.count.toLocaleString()}호` : "-"}</td>${n.group === "sale" ? `<td class="num">${wonRaw(h.price)}</td>` : `<td class="num">${wonRaw(h.deposit)}</td><td class="num">${h.monthly ? `${Math.round(h.monthly).toLocaleString()}원` : "-"}</td>`}</tr>`).join("")}</table></div>` : ""}
          <div class="note">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">공고 보기</a> · ` : ""}${safeUrl(n.detail?.pdf) ? `<a href="${esc(n.detail.pdf)}" target="_blank" rel="noopener">공고문 PDF</a> · ` : ""}출처: ${esc(n.from)}${n.read && !n.original ? " (공고문 원문은 아직 확인 전이에요)" : ""}</div>
        </div></details>`;
    }).join("") : `<div class="empty">${all.length ? "조건에 맞는 공고가 없어요" : "아직 받은 공고가 없어요. 다음 자동 수집 뒤에 보여요."}</div>`;
    $("#pList").querySelectorAll("table").forEach(cardTable);
  };
  const N = (data.news || []).slice(0, 15);
  $("#pNews").innerHTML = N.length ? `<ul class="pub-news">${N.map(i => `<li><a href="${esc(safeUrl(i.link) || "#/public")}" target="_blank" rel="noopener">${esc(i.title)}</a><span class="note">${esc(i.source || "")} · ${fmtDate(i.date)}${i.more ? ` · 비슷한 기사 ${i.more}건 더` : ""}</span></li>`).join("")}</ul>` : `<div class="empty">아직 모은 소식이 없어요</div>`;
  for (const [id, k] of [["#pSido", "sido"], ["#pOrg", "org"], ["#pGroup", "group"]]) {
    if ($(id)) $(id).onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st[k] = b.dataset.v; $(id).querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); draw(); };
  }
  draw();
  renderElig($("#pElig"), () => all.filter(n => publicStatus(n, today) !== "past" && checkNotice(n, EligMe.full()).v !== "no").length, draw);
}

// ------------------------------------------------------------------ 화면: 단지 상세

const PYEONG_NOTE = "평은 전용면적(집 안쪽 넓이) 기준이에요. 흔히 말하는 '25평형, 34평형'은 계단·복도 같은 공용면적까지 더한 크기라 더 커요. 보통 전용 59㎡가 24~25평형, 84㎡가 33~34평형이에요.";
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
      <div class="row" style="margin-bottom:4px"><h2 style="margin:0">${esc(c.apt)}</h2>${starC(meta)}${regBadges(sgg, false)}<span class="spacer"></span><a class="btn" id="toMoney" href="#/money/${esc(sgg)}">이 가격으로 자금 계산</a></div>
      <div class="note">${esc(regionName(sgg))} ${esc(c.dong)} ${esc(c.jibun)}${c.built ? ` · ${c.built}년 준공` : ""} · <span class="link" data-go="#/regions/${esc(sgg)}">${esc(regionName(sgg))} 시세 보기</span></div>
    </section>
    <section class="panel" id="cGeo"></section>
    <div class="row"><div class="seg" id="areaTabs" style="flex-wrap:wrap">${areas.map(([a, v]) => `<button class="tab${a === sel ? " on" : ""}" data-v="${a}">전용 ${a}㎡ (${pyeong(+a)}평) · ${v.n}건</button>`).join("")}</div></div>
    <p class="note" style="margin:-4px 0 12px">${PYEONG_NOTE}</p>
    <section class="cards" id="cCards"></section>
    <section class="panel"><div class="row"><h2 style="margin:0">매매·전세 실거래</h2><span class="spacer"></span><div class="seg" id="dRange">${[[1, "1년"], [3, "3년"], [0, "전체"]].map(([v, l]) => `<button class="${v === 3 ? "on" : ""}" data-v="${v}">${l}</button>`).join("")}</div></div>
      <div class="legend"><span><i style="background:var(--series-1);height:8px;width:8px;border-radius:50%"></i>매매</span><span><i style="background:var(--series-2);height:8px;width:8px;border-radius:50%"></i>신고가</span><span><i style="background:var(--series-3);height:8px;width:8px;border-radius:50%"></i>전세</span><span><i style="background:var(--series-1)"></i>3개월 중위가 (통계값)</span><span><i style="background:var(--gapc);height:10px"></i>전세갭 (매매 − 전세)</span></div>
      <div id="dChart"></div><p class="note" id="dNote"></p></section>
    <section class="panel"><h2>월별 거래가</h2><div class="legend"><span><i style="background:var(--series-1)"></i>중위가</span>${CPI ? `<span><i style="background:var(--series-2)"></i>물가 반영 (지금 돈 가치)</span>` : ""}<span><i style="background:var(--band);height:10px"></i>그 달 최저~최고</span></div><div id="cChart"></div></section>
    <section class="panel"><div class="row"><h2 style="margin:0">최근 거래</h2><span class="spacer"></span><label class="note"><input type="checkbox" id="onlyArea" checked> 선택한 면적만</label></div>
      <div class="tbl-wrap"><table id="cTbl"></table></div><div id="cMore" style="text-align:center;margin-top:10px"></div></section>`;
  renderGeo($("#cGeo"), c, sgg);
  if (!areas.length) $("#dChart").innerHTML = $("#cChart").innerHTML = `<div class="empty">시세로 볼 만한 거래가 없어요. 아래 목록에 해제·직거래만 있어요.</div>`;
  const draw = () => {
    const a = c.areas[sel];
    if (a) {
      const lastP = a.last[0], peak = a.peak[0];
      $("#toMoney").href = `#/money/${sgg}/${lastP}`;
      const tr = c.trades.filter(t => String(Math.round(t[1])) === sel && !t[6] && t[5] !== "직거래" && !t[7]).sort((x, y) => x[0].localeCompare(y[0]));
      const before = tr.filter(t => t[0] < a.last[1]).map(t => t[3]), prevTop = before.length ? Math.max(...before) : null;
      const since6 = ymd(new Date(new Date(LATEST.today + "T00:00:00") - 183 * 864e5));
      const p6 = tr.filter(t => t[0] >= since6).map(t => t[3]).sort((x, y) => x - y), med6 = p6.length ? p6[Math.floor(p6.length / 2)] : null;
      const r6 = (a.rents || []).filter(r => r[0] >= since6).map(r => r[1]).sort((x, y) => x - y), rmed = r6.length ? r6[Math.floor(r6.length / 2)] : null;
      $("#cCards").innerHTML = card("최근 거래가", won(lastP), `${a.last[1]} · ${a.last[2] ?? "-"}층`) +
        card("직전 최고", prevTop ? won(prevTop) : "-", prevTop ? `최근 거래 ${pctHtml((lastP / prevTop - 1) * 100)}` : "이전 거래 없음") +
        card("6개월 중위가", med6 ? won(med6) : "-", `${p6.length}건 · 통계값`) +
        card("전세가율", a.jr != null ? a.jr.toFixed(1) + "%" : "-", rmed ? `전세 중위 ${won(rmed)} · 갭 ${med6 ? won(Math.max(0, med6 - rmed)) : "-"}` : "최근 6개월 전세 거래 없음") +
        card(`${LATEST.historyFrom.slice(0, 4)}년 이후 최고가`, won(peak), `${a.peak[1]} · 최고 대비 ${(((lastP / peak) - 1) * 100).toFixed(1)}%`);
      let top = 0;
      const sale = tr.map(t => { const hi = top && t[3] > top; top = Math.max(top, t[3]); return [t[0], t[3], t[2], hi]; });
      const drawDeal = (yrs) => dealChart($("#dChart"), sale, (a.rents || []).map(r => [r[0], r[1], r[2]]), yrs);
      drawDeal(3);
      $("#dRange").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; $("#dRange").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); drawDeal(+b.dataset.v); };
      $("#dNote").textContent = (a.rents || []).length ? "점 하나가 실제 거래 한 건이에요(해제·직거래와 시세에서 크게 벗어난 거래는 뺐어요). 선은 3개월 이동 중위값(통계값)이고, 두 선 사이 칸이 전세갭이에요." : "이 면적의 전세 거래가 아직 없거나 전세 자료를 모으는 중이에요. 점 하나가 실제 매매 한 건이에요.";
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
    const allRows = c.trades.filter(t => !onlyArea || !sel || String(Math.round(t[1])) === sel), rows = allRows.slice(0, showN);
    $("#cMore").innerHTML = allRows.length > showN ? `<button class="btn" id="cMoreBtn">더 보기 (${showN} / ${allRows.length}건)</button>` : "";
    if ($("#cMoreBtn")) $("#cMoreBtn").onclick = () => { showN += 30; draw(); };
    $("#cTbl").innerHTML = rows.length ? `<tr><th>계약일</th><th class="num">전용 (전용평)</th><th class="num">동</th><th class="num">층</th><th class="num">거래가</th><th>구분</th></tr>` +
      rows.map(t => `<tr><td>${t[0]}</td><td class="num">${t[1]}㎡ (${pyeong(t[1])}평)</td><td class="num">${esc(t[4]) || "-"}</td><td class="num">${t[2] ?? ""}</td><td class="num"><b>${won(t[3])}</b>${t[6] ? `<span class="badge b-cancel">해제</span>` : ""}</td><td>${t[7] ? `<span class="badge b-direct">시세와 차이 큼</span>` : esc(t[5])}</td></tr>`).join("")
      : `<tr><td class="empty">거래가 없어요</td></tr>`;
    cardTable($("#cTbl"));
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

// ------------------------------------------------------------------ 규제 지역 자료 (토지거래허가구역·규제지역·외국인 허가제)
// 공식 오픈API가 없어 정부 발표를 보고 손으로 정리해요. 새 발표가 나오면 REG_DATA만 고치면 계산기·지도·단지 화면이 함께 바뀌어요.
// 시군구 단위로 단순화했어요(일부 동만 지정된 곳은 연표에만 적어요).
const GG12 = ["41290", "41210", "41131", "41133", "41135", "41111", "41115", "41117", "41173", "41465", "41430", "41450"];
const GG3 = ["41463", "41597", "41310"];
const SEOUL_ALL = ["11110", "11140", "11170", "11200", "11215", "11230", "11260", "11290", "11305", "11320", "11350", "11380", "11410", "11440", "11470", "11500", "11530", "11545", "11560", "11590", "11620", "11650", "11680", "11710", "11740"];
const REG_DATA = {
  asOf: "2026-12-19",
  layers: {
    toheo: { label: "토지거래허가구역", short: "토허", color: "var(--reg-toheo)", mean: "아파트를 사려면 구청 허가를 받아야 하고, 산 사람이 정해진 기간(보통 2년) 안에 직접 들어가 살아야 해요. 전세 끼고 사기(갭투자)가 막혀요.",
      zones: [
        { codes: [...SEOUL_ALL, ...GG12], what: "아파트(아파트로 바뀌는 연립·다세대 포함)", from: "2025-10-20", to: "2027-06-30", note: "2026-12-17 6개월 연장 의결(원래 2026-12-31까지)" },
        { codes: GG3, what: "아파트", from: "2026-07-05", to: "2027-12-31", note: "경기도 지정" },
      ] },
    reg: { label: "규제지역 (투기과열지구·조정대상지역)", short: "규제", color: "var(--reg-reg)", mean: "대출(LTV)이 40%로 줄고, 다주택자 세금이 무거워지며, 청약·전매 제한이 엄격해져요. 정부가 반년마다 유지할지 검토해요.",
      zones: [
        { codes: [...SEOUL_ALL, ...GG12], what: "투기과열지구 + 조정대상지역", from: "2025-10-16", to: null, note: "2026-12-17 유지 결정" },
        { codes: GG3, what: "투기과열지구 + 조정대상지역", from: "2026-07-01", to: null, note: "2026-12-17 유지 결정" },
      ] },
    foreign: { label: "외국인 주택 거래 허가제", short: "외국인", color: "var(--reg-foreign)", mean: "외국인이 주택을 살 때 허가를 받고 4개월 안에 입주해 2년 이상 살아야 해요. 내국인에게는 해당하지 않아요.",
      zones: [
        { codes: [...SEOUL_ALL, "28125", "28155", "28177", "28185", "28200", "28237", "28245", "28275", "28290",
          "41111", "41113", "41115", "41117", "41131", "41133", "41135", "41171", "41173", "41192", "41194", "41196", "41210", "41220", "41271", "41273", "41281", "41285", "41287", "41290", "41310", "41360", "41370", "41390", "41410", "41430", "41450", "41461", "41463", "41465", "41480", "41550", "41570", "41591", "41593", "41595", "41597", "41610", "41650"],
          what: "외국인의 주택 거래", from: "2025-08-26", to: "2027-08-25", note: "2026-08 1년 연장. 인천 제물포구는 옛 중구 지역만" },
      ] },
  },
  // 연표: [날짜, 종류(지정·연장·해제·유지), 지역, 내용, 출처 링크]
  timeline: [
    ["2020-06-23", "지정", "서울 송파 잠실·강남 삼성·청담·대치동", "국제교류복합지구 주변 토지거래허가구역 지정", ""],
    ["2021-04-27", "지정", "서울 압구정·여의도·목동·성수", "재건축 단지 주변 토지거래허가구역 지정 (서울시)", ""],
    ["2023-01-05", "해제", "서울·경기 대부분", "1·3 대책: 강남3구·용산만 남기고 규제지역 해제", ""],
    ["2025-02-13", "해제", "서울 잠실·삼성·대치·청담", "서울시, 아파트 291곳 토지거래허가구역 해제", ""],
    ["2025-03-24", "지정", "서울 강남3구·용산 전체", "아파트 전체 토지거래허가구역 지정 (3월 19일 발표)", ""],
    ["2025-08-26", "지정", "서울·인천·경기 대부분", "외국인 주택 거래 허가제 시행 (1년)", ""],
    ["2025-10-16", "지정", "서울 전역 · 경기 12곳", "10·15 대책: 투기과열지구·조정대상지역 지정", "https://www.mt.co.kr/estate/2025/10/15/2025101508131672772"],
    ["2025-10-20", "지정", "서울 전역 · 경기 12곳", "아파트 토지거래허가구역 지정 (2026년 말까지)", "https://www.mt.co.kr/estate/2025/10/15/2025101508131672772"],
    ["2026-07-01", "지정", "화성 동탄구 · 용인 기흥구 · 구리시", "규제지역 지정, 7월 5일부터 토지거래허가구역 (2027년 말까지)", "https://biz.sbs.co.kr/amp/article/20000319701"],
    ["2026-08-26", "연장", "서울·인천·경기 대부분", "외국인 주택 거래 허가제 1년 연장 (2027-08-25까지)", "https://www.korea.kr/news/customizedNewsView.do?newsId=148970419"],
    ["2026-12-17", "연장", "서울 전역 · 경기 12곳", "토지거래허가구역 6개월 연장 (2027-01-01 ~ 06-30), 규제지역 유지, 용산정비창 주변 1년 연장", "https://www.intn.co.kr/news/articleView.html?idxno=3001106"],
  ],
};
const regZones = (layer, code, day = ymd(new Date())) => REG_DATA.layers[layer].zones.filter(z => z.codes.includes(String(code)) && z.from <= day && (!z.to || day <= z.to));

// ------------------------------------------------------------------ 화면: 자금·대출 계산기
// 계산 규칙은 calc.js에 있어요. 여기서는 지역 규제 여부만 정해요.
const REG_GG = new Set([...GG12, ...GG3]); // 규제지역 경기 15곳 (REG_DATA와 같은 목록)
const REGULATED = { has: (c) => String(c).startsWith("11") || REG_GG.has(String(c)) }; // 서울 전역 + 경기 15곳
const Money = {
  get() { try { return JSON.parse(localStorage.getItem("money-v1")) || {}; } catch { return {}; } },
  save(v) { localStorage.setItem("money-v1", JSON.stringify(v)); },
};


async function renderMoney(app, sggArg, priceArg) {
  const N = await load("news.json").catch(() => null);
  const mort = N?.indicators?.mortgage?.points?.at(-1);
  const saved = Money.get();
  const st = Object.assign({ price: 90000, sgg: "", hold: "none", income: 8000, debt: 0, cash: 30000, rate: mort ? mort[1] : 4.5,
    years: 30, stress: 3.0, dsr: 40, big: false, etc: 300, pubRatio: 69, bankCap: 0, live: true }, saved);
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
          <label class="f chk"><input type="checkbox" id="mLive"${st.live ? " checked" : ""}> 이 집에 직접 살 거예요 (종부세 공제가 달라져요)</label>
          ${num("mCash", "지금 쓸 수 있는 현금", st.cash, "만원", "예금·전세보증금 돌려받을 돈 등", 500)}
          ${num("mIncome", "부부 합산 연소득", st.income, "만원", "세전. 2027년 1월부터는 소득이 전년보다 20% 넘게 늘면 2년 평균, 30% 넘게 늘면 3년 평균으로 보는 방안이 예고돼 있어요(2026-12-18 보도, 확정 전). 해당되면 평균으로 넣어 보세요", 100)}
          ${num("mDebt", "다른 대출 1년 원리금", st.debt, "만원", "신용대출·자동차 할부 등, 없으면 0", 100)}
        </div>
        <h2 style="margin-top:20px">대출 조건</h2>
        <div class="form">
          ${num("mRate", "주담대 금리", st.rate, "%", mort ? `최근 은행 평균 ${mort[1]}% (${mort[0].slice(0, 4)}.${mort[0].slice(4)}, 한국은행)` : "", 0.05)}
          ${num("mYears", "만기", st.years, "년", "수도권은 최대 30년", 1)}
          ${num("mStress", "스트레스 금리", st.stress, "%p", "DSR 계산 때만 더하는 금리. 수도권 변동금리 3.0%p, 고정 기간이 길면 줄어요", 0.1)}
          ${num("mBank", "은행 자체 한도", st.bankCap, "만원", "없으면 0. 정부 규제보다 낮게 정한 은행이 있어요. 국민은행은 집 살 때 받는 주담대를 3억까지만 해 줘요(2026-12-09 기사 기준)", 1000)}
          ${num("mEtc", "기타 비용", st.etc, "만원", "법무사·등기·이사 등 대략", 50)}
        </div>
      </section>
      <div>
        <section class="panel" id="mResult"></section>
        <section class="panel" id="mHoldTax"></section>
        <section class="panel" id="mTable"></section>
      </div>
    </div>
    <p class="note">${RULES_AS_OF} 기준 규칙으로 계산한 <b>대략적인 값</b>이에요: 규제지역은 서울 전역과 경기 15곳(과천·광명·성남 분당·수정·중원·수원 장안·팔달·영통·안양 동안·용인 수지·기흥·의왕·하남·구리·화성 동탄), 수도권 주담대 최대 6억(집값 15억 초과 4억, 25억 초과 2억), 은행 DSR 40%. 취득세는 고른 집 보유 상황에 맞춰 계산하고(집을 계속 갖고 더 사면 2주택은 조정대상지역 8%, 3주택은 8~12%), 중개보수는 법정 상한에 부가세 10%를 더했어요. 디딤돌·보금자리 같은 정책대출은 <a href="#/policy">정책 대출</a> 화면에서 따로 볼 수 있어요. 은행별 심사는 반영하지 않았어요. 실제 한도는 은행 상담으로 확인하세요.</p>`;
  $("#mSgg").value = st.sgg;
  const read = () => {
    const v = (id) => +$(id).value || 0;
    Object.assign(st, { price: v("#mPrice"), sgg: $("#mSgg").value, hold: $("#mHold").value, income: v("#mIncome"), debt: v("#mDebt"),
      cash: v("#mCash"), rate: v("#mRate"), years: Math.min(50, Math.max(1, v("#mYears"))), stress: v("#mStress"), big: $("#mBig").checked, etc: v("#mEtc"),
      bankCap: v("#mBank"), live: $("#mLive").checked });
    Money.save(st);
  };
  const draw = () => {
    read();
    $("#mPriceTxt").textContent = st.price ? won(st.price) : "";
    const calc = { ...st, reg: REGULATED.has(st.sgg) };
    const R = moneyCalc(calc), L = R.L;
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
        <tr><td>취득세 ${R.tax.rate}%${R.tax.heavy ? ` (${homesAfter(st.hold)}주택 중과)` : ""}</td><td class="num">${won(Math.round(R.tax.tax))}</td></tr>
        <tr><td>지방교육세${st.big ? " · 농어촌특별세" : ""}</td><td class="num">${won(Math.round(R.tax.edu + R.tax.rural))}</td></tr>
        ${R.tax.relief ? `<tr><td>생애최초 감면 (조건 충족 시)</td><td class="num">−${won(Math.round(R.tax.relief))}</td></tr>` : ""}
        <tr><td>중개보수 상한 (부가세 포함)</td><td class="num">${won(Math.round(R.fee))}</td></tr>
        <tr><td>기타 비용</td><td class="num">${won(st.etc)}</td></tr>
        ${st.hold === "multi" ? `<tr><td colspan="2" class="note">이 집이 세 번째 집이라고 보고 계산했어요. 네 번째부터는 지역과 관계없이 12%예요.</td></tr>` : ""}
        <tr class="sum"><td>합계</td><td class="num">${won(Math.round(R.cost))}</td></tr>
      </tbody></table>
      <div class="callout">지금 현금으로 이 지역에서 살 수 있는 집값은 최대 <b>${won(maxPrice(calc))}</b> 정도예요.</div>`;
    const homes = homesAfter(st.hold), ratio = st.pubRatio || 69, H = holdTax(st.price, homes, ratio, 2027, st.live), H26 = holdTax(st.price, homes, ratio, 2026, st.live);
    $("#mHoldTax").innerHTML = `<h2>세금 한눈에 <span class="note">이 집을 사고 갖고 있으면</span></h2>
      <div class="big-row">
        <div><div class="label">살 때 한 번</div><div class="score-big">${won(Math.round(R.tax.tax + R.tax.edu + R.tax.rural - (R.tax.relief || 0) + R.fee))}</div><div class="note">취득세·지방교육세 + 중개보수</div></div>
        <div><div class="label">매년 (보유세, 2027년 기준)</div><div class="score-big">${won(Math.round(H.total))}</div><div class="note">재산세 + 종부세, 한 달 약 ${won(Math.round(H.total / 12))}${Math.round(H.total) !== Math.round(H26.total) ? ` · 2026년 기준이면 ${won(Math.round(H26.total))}` : ""}</div></div>
      </div>
      <table class="mini" style="margin-top:12px"><tbody>
        <tr><td>공시가격 (시세의 <input type="number" id="mPubRatio" value="${st.pubRatio || 69}" min="30" max="100" step="1" class="tiny-inp">%)</td><td class="num">${won(Math.round(H.pub))}</td></tr>
        <tr><td>재산세 (과세표준 = 공시가격 × ${H.fmv}%${homes === 1 && H.pub <= 90000 ? ", 1주택 특례세율" : ""})</td><td class="num">${won(Math.round(H.prop))}</td></tr>
        <tr><td>도시지역분 · 지방교육세</td><td class="num">${won(Math.round(H.city + H.edu))}</td></tr>
        <tr><td>종합부동산세 (${H.pub > H.free ? `공시가격 ${won(H.ded)} 넘는 부분 × ${H.compFmv}%, ${homes === 1 ? "1주택" : "이 집만"}` : `공시가격 ${won(H.free)}까지 없음`})</td><td class="num">${H.comp > 0 ? won(Math.round(H.comp)) : "없음"}</td></tr>
        ${H.comp > 0 ? `<tr><td>농어촌특별세 (종부세의 20%)</td><td class="num">${won(Math.round(H.rural))}</td></tr>` : ""}
        <tr class="sum"><td>1년 보유세 합계</td><td class="num">${won(Math.round(H.total))}</td></tr>
      </tbody></table>
      <p class="note">공시가격은 실제 발표값이 아니라 시세 × 비율로 어림했어요(아파트 평균 약 69%). 정확한 공시가격은 <a href="https://www.realtyprice.kr" target="_blank" rel="noopener">부동산공시가격알리미</a>에서 볼 수 있어요. 재산세는 7월·9월에 반씩, 종부세는 12월에 내요. </p><p class="note"><b>종부세는 2026년 12월 2일 국회를 통과한 개정 내용(2027년분)으로 계산했어요.</b> 1주택은 공시가격 14억까지 없고, 넘으면 직접 살 때 14억, 안 살 때 12억을 빼요. 집값에 곱하는 비율은 새 하한인 70%로 봤는데 실제 비율은 시행령으로 정해져요. 2028년에는 세율이 한 번 더 올라요. 나이·거주 기간 세액공제(2027년 한도 800만 원)와 세금 증가 상한(전년의 150%)은 빼고 계산해서 실제 세금은 더 적을 수 있어요.${homes > 1 ? " <b>2주택 이상은 이 집 하나만 계산한 값이에요.</b> 실제로는 가진 집의 공시가격을 모두 더해 매겨서 더 많이 나와요." : ""} <a href="#/terms">용어 사전</a>에서 세금 용어를 쉽게 볼 수 있어요.</p>`;
    $("#mPubRatio").onchange = (e) => { st.pubRatio = Math.min(100, Math.max(30, +e.target.value || 69)); Money.save(st); draw(); };
    const prices = [50000, 70000, 90000, 120000, 150000, 200000];
    $("#mTable").innerHTML = `<h2>집값별로 보면</h2><div class="tbl-wrap"><table><thead><tr><th>집값</th><th class="num">대출</th><th class="num">필요한 현금</th><th class="num">월 상환</th><th></th></tr></thead><tbody>${prices.map(pr => {
      const r = moneyCalc({ ...calc, price: pr });
      return `<tr><td>${won(pr)}</td><td class="num">${won(r.loan)}</td><td class="num">${won(Math.round(r.need))}</td><td class="num">${won(Math.round(r.monthly))}</td><td>${r.short <= 0 ? `<span class="badge b-ok">가능</span>` : `<span class="badge b-no">${won(Math.round(r.short))} 부족</span>`}</td></tr>`;
    }).join("")}</tbody></table></div><p class="note">지금 고른 지역·조건 그대로 집값만 바꿔 계산했어요.</p>`;
    cardTable($("#mTable table"));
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
    <p class="note">실거래 가격지수: 같은 단지·같은 면적끼리만 비교해서 달마다 시세가 얼마나 움직였는지 계산했어요(첫 달 = 100). 해제·직거래와 시세에서 크게 벗어난 거래는 뺐어요. 이 대시보드가 국토부 실거래가로 직접 계산한 값이라 한국부동산원 공식 지수와는 다를 수 있어요.</p>`;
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
    <p class="note">계약일 기준, 해제된 거래는 빼요. 최고가 대비는 같은 단지·같은 면적의 ${sinceTxt()} 최고 거래와 비교하고, 직거래와 시세에서 크게 벗어난 거래는 빼요. 한 건의 거래라 층·향·수리 상태에 따라 차이가 클 수 있어요.</p>`;
  const draw = () => {
    const since = ymd(new Date(Date.now() - st.days * 864e5));
    const T = TRADES.filter(t => !t.cancel && t.date >= since && (!st.sido || sidoOf(t.sgg) === st.sido));
    const line = (t, right) => `<tr><td>${cLink(t.sgg, t.cid, t.apt)}${typeBadges(t)}<div class="note">${esc(regionName(t.sgg))} ${esc(t.dong)} · ${t.area}㎡ · ${t.floor ?? "-"}층 · ${t.date.slice(5)}</div></td><td class="num">${right}</td></tr>`;
    const box = (title, rows, hint) => `<section class="panel"><h2>${title}</h2>${hint ? `<p class="note" style="margin-top:-8px">${hint}</p>` : ""}<table class="top-tbl"><tbody>${rows || `<tr><td class="empty">해당 거래가 없어요</td></tr>`}</tbody></table></section>`;
    const top = [...T].sort((a, b) => b.price - a.price).slice(0, 15);
    const highs = T.filter(isHigh).sort((a, b) => b.date.localeCompare(a.date) || b.price - a.price).slice(0, 15);
    const drops = T.filter(t => isMarket(t) && t.peak && t.peak > t.price).map(t => ({ t, d: (t.price / t.peak - 1) * 100 })).sort((a, b) => a.d - b.d).slice(0, 15);
    const per = {};
    for (const t of T) { const k = t.cid; (per[k] ||= { t, n: 0, ps: [] }).n++; per[k].ps.push(t.price); }
    const busy = Object.values(per).sort((a, b) => b.n - a.n).slice(0, 15);
    const pp = [...T].map(t => ({ t, v: t.price / (t.area / 3.3058) })).sort((a, b) => b.v - a.v).slice(0, 15);
    $("#tops").innerHTML =
      box("가장 비싼 거래", top.map(t => line(t, `<b>${won(t.price)}</b>`)).join("")) +
      box("신고가 거래", highs.map(t => line(t, `<b>${won(t.price)}</b><div class="note">이전 ${won(t.prevTop)} ${pctHtml((t.price / t.prevTop - 1) * 100)}</div>`)).join(""), "같은 단지·면적에서 이전 최고가를 넘은 거래") +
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
      ${item("신고가", "같은 단지·같은 전용면적(소수점 반올림)에서 이 대시보드가 가진 거래(" + sinceTxt() + ") 가운데 이전 최고 거래가보다 높게 계약된 거래예요. 그 전의 더 높은 값(예: 2021년)은 비교에 없으니 '역대 최고'가 아닐 수 있어요. 한 번 받은 달은 지우지 않아서 비교 기간은 갈수록 길어져요.")}
      ${item("최고가 대비 하락률", "같은 단지·같은 면적의 " + sinceTxt() + " 최고 거래가와 최근 3개월 거래 중위가(순위 화면) 또는 그 거래가(주요 거래 화면)를 비교한 값이에요. 층·동·수리 상태 차이를 따로 보정하지 않아요.")}
      ${item("해제", "계약이 취소되어 국토부에 해제 신고된 거래예요. 해제된 거래는 중위가·신고가·지수 계산에서 모두 빼요. 해제일은 해제 신고된 날짜예요. 몇 달 지나서 해제되는 거래도 있어서, 최근 3개월은 매일, 더 오래된 달은 약 2주에 한 번씩 돌아가며 다시 확인해요.")}
      ${item("직거래·중개거래", "국토부 자료의 거래 유형을 그대로 보여줘요. 직거래는 시세보다 낮은 가족 간 거래가 섞여 있어서, 거래 목록과 거래량에는 넣지만 중위가·신고가·최고가·지수·전세가율 계산에서는 빼요.")}
      ${item("시세와 차이 큰 거래", "같은 단지·같은 면적의 앞뒤 1년 거래(3건 이상) 중위가보다 30% 넘게 싸거나 60% 넘게 비싼 거래예요. 금액을 잘못 적었거나 특수한 사정이 있을 수 있어 목록에는 표시만 하고 시세 계산에서는 빼요.")}
      ${item("평과 평형", PYEONG_NOTE)}
    </section>
    <section class="panel"><h2>통계값 계산</h2>
      ${item("중위가·중위 평당가", "그 달 거래를 가격순으로 줄 세웠을 때 가운데 값이에요. 평당가는 전용면적 3.3058㎡를 1평으로 계산해요. 거래가 3건 미만인 달은 비워 둬요.")}
      ${item("가격 1년 변화", "아래 실거래 가격지수의 최근 3개월 평균을 1년 전 같은 3개월과 비교해요. 중위 평당가로 비교하면 비싼 집이 덜 팔린 것만으로도 '하락'으로 보여서 쓰지 않아요.")}
      ${item("거래량 변화", "이번 달은 신고가 덜 들어와서 빼고, 직전 3개월 거래 수를 1년 전 같은 3개월과 비교해요.")}
      ${item("실거래 가격지수", "두 달 이상 거래된 단지·면적마다 '원래 비싼 정도'를 따로 떼어 내고, 남은 값으로 달마다 시세가 얼마나 움직였는지 계산해요(첫 달 = 100, 고정효과 모형). 25% 넘게 벗어난 값은 빼고 다시 맞춰요. 한국부동산원이나 KB의 공식 지수가 아니에요.")}
      ${item("물가 반영 가격", "한국은행 소비자물가지수로 예전 가격을 최근 달의 돈 가치로 바꾼 값이에요. 예: 5년 전 10억에 물가가 15% 올랐다면 지금 돈으로 11억 5천만 원이에요.")}
      ${item("신축 시세 대비 (청약)", "분양가 평당가를 같은 시군구의 준공 5년 이내 아파트 최근 3개월 중위 평당가와 비교해요. 입지·브랜드·면적 차이는 반영하지 않아요.")}
    </section>
    <section class="panel"><h2>계산기</h2>
      ${item("자금·대출 계산기", "LTV, 대출 최대 금액, DSR(스트레스 금리 포함) 중 가장 작은 값을 대출 한도로 보고, 취득세(집 수와 조정대상지역에 따른 중과 포함)·중개보수 상한·기타 비용을 더해 필요한 현금을 계산해요. 정책대출과 은행별 심사는 반영하지 않아요.")}
      ${item("청약 가점", "무주택 기간(32점), 부양가족(35점), 통장 가입 기간(17점)을 주택공급규칙 표대로 계산해요. 배우자 통장은 50%를 최대 3점까지 더해요. 실제 자격은 청약홈에서 확인하세요.")}
      ${item("월세 갱신", "계약갱신청구권으로 갱신할 때 올릴 수 있는 한도는 5%예요. 보증금과 월세를 함께 비교할 때는 전월세 전환율(기준금리 + 2%p, 최대 10%)로 환산해요. 지자체 조례로 상한이 더 낮을 수 있어요.")}
    </section>
    <section class="panel"><h2>출처</h2><p class="note" style="font-size:13px">국토교통부 아파트 매매 실거래가(공공데이터포털) · 한국부동산원 청약홈 분양정보·경쟁률(공공데이터포털) · LH 분양임대공고문·국토교통부 마이홈포털 모집공고(공공데이터포털) · 한국은행 경제통계시스템(기준금리, 주담대 금리, 원/달러 환율, 소비자물가지수) · 국토교통부·정책브리핑 보도자료 · Google 뉴스 검색 결과(제목·링크) · 지도 경계: 통계청 SGIS(공공누리 제1유형), vuski/admdongkor(CC BY 4.0)</p></section>`;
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
    cardTable($("#sTbl"));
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
const isHigh = (t) => isMarket(t) && !!t.prevTop && t.price > t.prevTop;
const isDrop = (t) => isMarket(t) && t.prevTop && t.price < t.prevTop;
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
        <p class="note">직전 최고 대비: 같은 단지·같은 면적에서 이 거래 전까지(${sinceTxt()}) 가장 비쌌던 거래와 비교해요. 전세가율은 같은 단지·면적의 최근 6개월 전세 중위 보증금 ÷ 매매 중위가예요(통계값).</p>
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
        return `<tr><td>${cLink(t.sgg, t.cid, t.apt)}${badge}${typeBadges(t)}<div class="note">${esc(regionName(t.sgg))} ${esc(t.dong)}</div></td><td class="num">${t.area}㎡</td><td class="num">${t.floor ?? ""}층</td>
          <td class="num"><b>${won(t.price)}</b></td><td class="num">${d == null ? `<span class="note">첫 거래</span>` : `<span class="${d >= 0 ? "up" : "down"}">${d >= 0 ? "+" : "−"}${won(Math.abs(d))}</span> <span class="note">(${(d / t.prevTop * 100).toFixed(1)}%)</span>`}</td>
          <td class="num">${t.jr != null ? `${Math.round(t.jr)}% <span class="jrbar"><i style="width:${Math.min(100, t.jr)}%"></i></span>` : `<span class="note">-</span>`}</td>
          <td class="num">${t.date.slice(2).replace(/-/g, ".")}</td><td class="num">${t.firstSeen ? t.firstSeen.slice(2).replace(/-/g, ".") : "-"}</td></tr>`;
      }).join("") : `<tr><td class="empty">조건에 맞는 거래가 없어요</td></tr>`;
    cardTable($("#trT"));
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
      <p class="note">대표 면적은 ${sinceTxt()} 거래가 가장 많은 면적이에요. 최고가도 이 기간 안의 실거래 최고가예요. 전세가율은 최근 6개월 전세 중위 보증금 ÷ 매매 중위가(통계값)예요.</p>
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
    const ppy = (arr) => { const v = arr.filter(isMarket).map(t => t.price / (t.area / 3.3058)).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
    const L = list.filter(x => !st.dong || x.dong === st.dong);
    const jrs = L.map(x => x.jr).filter(v => v != null).sort((a, b) => a - b);
    const w = !st.dong ? R?.win?.["30"]?.["전체"]?.[st.sgg] : null;
    const name = regionName(st.sgg) + (st.dong ? " " + st.dong : "");
    const p30 = ppy(t30);
    $("#xCards").innerHTML =
      card("최근 30일 거래", t30.length.toLocaleString() + "건", `직전 30일 ${t60.length.toLocaleString()}건 · 계약일 기준 (신고 늦게 들어와요)`) +
      card("30일 중위 평당가", p30 ? won(Math.round(p30)) : "-", "통계값 · 어떤 집이 팔렸는지에 따라 달라져요. 오르내림은 옆의 '가격 변화'로 보세요") +
      card("가격 변화", w?.[0] != null ? pctHtml(w[0]) : "-", w ? `같은 단지·면적 ${w[1]}쌍 비교 · 30일` : st.dong ? "동 단위는 표본이 적어 시군구에서만 보여줘요" : "비교쌍이 부족해요") +
      card("신고가 (30일)", t30.filter(isHigh).length + "건", `직전 최고 대비 하락 ${t30.filter(isDrop).length}건`) +
      card("전세가율", jrs.length >= 3 ? jrs[Math.floor(jrs.length / 2)].toFixed(1) + "%" : "-", jrs.length >= 3 ? `단지 ${jrs.length}곳 중위값 · 통계값` : "전세 자료를 모으는 중이에요");
    $("#xMix").innerHTML = mixDonuts(T.filter(t => t.date >= d90), "최근 3개월");
    const hi = T.filter(t => t.date >= d90 && isHigh(t) && t.prevTop).sort((a, b) => (b.price / b.prevTop) - (a.price / a.prevTop)).slice(0, 10);
    $("#xHi").innerHTML = hi.length ? `<tr><th>단지</th><th class="num">거래가</th><th class="num">직전 최고 대비</th><th class="num">계약일</th></tr>` + hi.map(t =>
      `<tr><td>${cLink(t.sgg, t.cid, t.apt)}<div class="note">${esc(t.dong)} · ${t.area}㎡</div></td><td class="num"><b>${won(t.price)}</b></td><td class="num"><span class="up">+${won(t.price - t.prevTop)}</span> <span class="note">(${((t.price / t.prevTop - 1) * 100).toFixed(1)}%)</span></td><td class="num">${t.date.slice(2).replace(/-/g, ".")}</td></tr>`).join("")
      : `<tr><td class="empty">최근 3개월 신고가가 없어요</td></tr>`;
    cardTable($("#xHi"));
    const notices = (A?.notices || []).filter(n => String(n.sgg || "") === st.sgg);
    renderSupply($("#xSup"), S, st.sgg, name, notices.length, L);
    const sorters = { n: (a, b) => b.n - a.n, walk: (a, b) => (a.geo?.st?.[0]?.[2] ?? 999) - (b.geo?.st?.[0]?.[2] ?? 999), last: (a, b) => b.last[0] - a.last[0], drop: (a, b) => (a.last[0] / a.peak[0]) - (b.last[0] / b.peak[0]), built: (a, b) => (b.built || 0) - (a.built || 0), jr: (a, b) => (b.jr ?? -1) - (a.jr ?? -1) };
    const rows = [...L].sort(sorters[st.sort]);
    $("#xList").innerHTML = rows.length ? `<tr><th>단지</th><th class="num">입주</th><th class="num">대표 면적</th><th class="num">${LATEST.historyFrom.slice(0, 4)}년 이후 최고</th><th class="num">최근 거래</th><th class="num">최고 대비</th><th class="num">전세가율</th><th>가까운 역</th><th class="num">거래 수</th></tr>` +
      rows.slice(0, st.shown).map(x => `<tr><td>${cLink(st.sgg, x.cid, x.apt)}<div class="note">${esc(x.dong)}</div></td><td class="num">${x.built || "-"}</td><td class="num">${x.area}㎡ <span class="note">(${pyeong(x.area)}평)</span></td>
        <td class="num">${won(x.peak[0])}<div class="note">${x.peak[1].slice(2).replace(/-/g, ".")}</div></td><td class="num"><b>${won(x.last[0])}</b><div class="note">${x.last[1].slice(2).replace(/-/g, ".")}</div></td>
        <td class="num">${pctHtml((x.last[0] / x.peak[0] - 1) * 100)}</td><td class="num">${x.jr != null ? Math.round(x.jr) + "%" : `<span class="note">-</span>`}</td><td>${x.geo?.st?.[0] ? `${esc(x.geo.st[0][0])}<div class="note">도보 약 ${x.geo.st[0][2]}분</div>` : `<span class="note">-</span>`}</td><td class="num">${x.n}</td></tr>`).join("")
      : `<tr><td class="empty">거래된 단지가 없어요</td></tr>`;
    cardTable($("#xList"));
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
      <div class="legend" style="margin-top:10px">${DROP_COLORS.map(([, c, l]) => `<span><i style="background:${c};height:10px;width:10px;border-radius:50%"></i>${l}</span>`).join("")}<span><i style="background:#9a9a9a;height:10px;width:10px;border-radius:50%"></i>거래 적음</span><span class="note">· 점 크기 = 거래 수 · 색 = 대표 면적의 최근 거래가가 ${sinceTxt()} 최고가보다 얼마나 낮은지</span></div>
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
        <div style="margin-top:6px">전용 ${area}㎡ (${pyeong(+area)}평) 최근 <b>${won(v.last[0])}</b> <span class="note">${v.last[1]}</span></div>
        <div>${LATEST.historyFrom.slice(0, 4)}년 이후 최고 ${won(v.peak[0])} ${drop != null ? `(${drop >= 0 ? "+" : ""}${drop.toFixed(1)}%)` : ""}</div>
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
  const t = LATEST.tradeDay, day = newDay();
  const item = (l, v, cls = "") => `<span class="st-i"><span class="st-l">${l}</span> <b class="${cls}">${v}</b></span>`;
  const fresh = TRADES.filter(x => isNew(x) && !x.cancel), hiCount = fresh.filter(isHigh).length, dropCount = fresh.filter(isDrop).length;
  const parts = [
    `<span class="st-i"><b>시장 요약</b> <span class="st-l">기준 ${+t.slice(5, 7)}.${+t.slice(8)} ${LATEST.tracking ? "신고분" : "계약분"}</span></span>`,
    LATEST.tracking ? item(`${day} 신고가`, hiCount + "건", "up") + item("직전 최고 대비 하락", dropCount + "건", "down") + item(`${day} 새 거래`, fresh.length.toLocaleString() + "건") : "",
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
  apply: [["apply", "#/apply", "청약 일정·경쟁률"], ["public", "#/public", "공공 전세·임대"]],
  mine: [["money", "#/money", "자금·대출 계산"], ["policy", "#/policy", "정책 대출"], ["rent", "#/rent", "전월세 갱신"], ["schools", "#/schools", "학교"], ["terms", "#/terms", "용어 사전"]],
  news: [["news", "#/news", "뉴스·정책"], ["reg", "#/reg", "규제 지역"], ["eras", "#/eras", "정권별 집값"]],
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
const CAT = ["var(--cat-1)", "var(--cat-3)", "var(--cat-4)", "var(--cat-2)", "var(--cat-0)"]; // 파란색은 가장 작은 몫에만
function mixDonuts(T, basis) {
  const n = T.length;
  const hi = T.filter(isHigh).length, dn = T.filter(isDrop).length, first = T.filter(t => !t.prevTop).length;
  const band = (lo, hi2) => T.filter(t => t.area > lo && t.area <= hi2).length;
  const price = (lo, hi2) => T.filter(t => t.price > lo && t.price <= hi2).length;
  return `<div class="donuts">
    ${donut(`직전 최고가와 비교 (${basis})`, [{ label: "신고가", value: hi, color: CAT[0] }, { label: "직전 최고보다 낮음", value: dn, color: "var(--cat-low)" }, { label: "첫 거래·직거래 등", value: Math.max(0, n - hi - dn), color: CAT[4] }], n.toLocaleString(), "거래")}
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

// ------------------------------------------------------------------ 부동산 용어 사전 (내용은 terms.js)
const termState = { q: "", cat: "" };
async function renderTerms(app) {
  await loadScript("terms.js");
  const st = termState, cats = ["매매·계약", "대출", "세금", "청약", "임대차", "정비사업", "시장"].filter(c => TERMS.some(t => t[0] === c));
  app.innerHTML = `
    <section class="panel">
      <div class="glance-hero" style="margin:0 0 12px">${HOUSE_ART}<div><b>부동산 용어 사전</b><p>${TERMS.length}개 · 어려운 말을 초·중학생도 알 수 있게 비유로 먼저 풀고, 자세한 설명과 숫자 예시를 붙였어요. 숫자 예시는 이해를 돕는 가상 계산이고, 제도 숫자는 ${RULES_AS_OF} 기준이라 바뀔 수 있어요.</p></div></div>
      <div class="row"><input type="search" id="tq" placeholder="예: DSR, 전세가율, 가점, 등기부" value="${esc(st.q)}" style="flex:1;min-width:200px">
        <div class="seg" id="tcat">${[["", "전체"]].concat(cats.map(c => [c, c])).map(([v, l]) => `<button class="${v === st.cat ? "on" : ""}" data-v="${v}">${l}</button>`).join("")}</div></div>
    </section>
    <div id="tlist" class="terms"></div>`;
  const draw = () => {
    const q = st.q.toLowerCase().replace(/\s/g, "");
    const L = TERMS.filter(t => (!st.cat || t[0] === st.cat) && (!q || (t[1] + t[2] + t[3] + t[4] + (TERM_KID[t[1]] || "")).toLowerCase().replace(/\s/g, "").includes(q)));
    $("#tlist").innerHTML = L.length ? L.map(([c, name, alias, desc, ex]) => `
      <article class="panel term"><div class="row" style="margin:0 0 6px"><h2 style="margin:0">${esc(name)}</h2>${alias ? `<span class="note">${esc(alias)}</span>` : ""}<span class="spacer"></span><span class="badge">${esc(c)}</span></div>
        ${TERM_KID[name] ? `<div class="term-kid"><b>쉽게 말하면</b> ${esc(TERM_KID[name])}</div>` : ""}<p><b class="term-lbl">조금 더 자세히</b> ${esc(desc)}</p><div class="term-ex"><b>예시</b> ${esc(ex)}</div></article>`).join("")
      : `<section class="panel"><div class="empty">'${esc(st.q)}'에 맞는 용어가 없어요</div></section>`;
  };
  draw();
  $("#tq").oninput = (e) => { st.q = e.target.value.trim(); draw(); };
  $("#tcat").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st.cat = b.dataset.v; $("#tcat").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); draw(); };
}


// ------------------------------------------------------------------ 화면: 정권별 집값 (사실과 해석을 나눠서)
// 지수는 한국은행 ECOS에 실린 KB 주택매매가격지수(월별, 2022년 1월=100). 정책 연표는 정부 발표 기준 사실만 적고,
// '흔히 꼽는 원인'은 해석이라 따로 표시해요. 성향은 소속 정당 계열을 기준으로 단순하게 나눈 거예요.
const LEAN_COLOR = { "보수": "var(--lean-con)", "진보": "var(--lean-pro)", "대행": "var(--lean-act)" };
const LEAN_BG = { "보수": "var(--lean-con-bg)", "진보": "var(--lean-pro-bg)", "대행": "var(--lean-act-bg)" };
const LEAN_LABEL = { "보수": "보수 계열", "진보": "진보 계열", "대행": "권한대행" };
const ERAS = [
  { id: "jdh", name: "전두환", s: "198009", e: "198802", party: "민주정의당", lean: "보수", short: true,
    policies: [["1980.9", "취임 (그래프는 KB 지수가 시작하는 1986년 1월부터 보여요)"]],
    facts: ["1986~88년 저유가·저금리·달러 약세가 겹친 '3저 호황'으로 경기가 좋았어요.", "1988년 서울 올림픽을 앞두고 돈이 많이 풀렸어요."],
    view: "경기 호황과 늘어난 소득이 집값 상승의 바탕이 됐다는 평가가 많아요." },
  { id: "rtw", name: "노태우", s: "198802", e: "199302", party: "민주정의당 → 민주자유당", lean: "보수",
    policies: [["1989.4", "주택 200만 호 건설 계획 · 분당·일산 등 1기 신도시 발표"], ["1989.12", "토지공개념 3법 (택지소유상한제·토지초과이득세·개발이익환수제)"], ["1990.5", "5·8 조치: 대기업 비업무용 부동산 매각 지시"]],
    facts: ["1988~1990년 서울 아파트값이 짧은 기간에 크게 올랐어요.", "1991년부터 1기 신도시 입주가 시작돼 새 집이 한꺼번에 늘었어요."],
    view: "초반 급등은 3저 호황의 돈과 주택 부족 때문, 후반 안정은 대규모 공급(200만 호)이 시장에 풀린 효과로 보는 시각이 많아요." },
  { id: "kys", name: "김영삼", s: "199302", e: "199802", party: "민주자유당 → 신한국당", lean: "보수",
    policies: [["1993.8", "금융실명제 (긴급명령)"], ["1995.7", "부동산실명제 시행: 남의 이름으로 부동산을 사는 것 금지"], ["1997.11", "외환위기, IMF 구제금융 신청"]],
    facts: ["1기 신도시 입주가 이어지며 집값이 오랫동안 크게 오르지 않았어요.", "임기 말 외환위기로 금리가 급등하고 기업이 연쇄 부도났어요."],
    view: "공급이 충분했던 데다 실명제로 투기 자금이 숨기 어려워져 안정됐다는 평가가 일반적이에요." },
  { id: "kdj", name: "김대중", s: "199802", e: "200302", party: "새정치국민회의 → 새천년민주당", lean: "진보",
    policies: [["1998", "외환위기 극복을 위한 부동산 경기 부양 시작"], ["1998~99", "분양가 자율화 · 분양권 전매 허용 · 청약 자격 완화"], ["1998~2001", "신축 주택 양도세 한시 면제 · 취득세 감면"], ["2002", "투기과열지구 다시 지정 등 규제로 방향 전환"]],
    facts: ["1998년 외환위기 직후 집값이 크게 떨어졌어요.", "2000년대 초 금리가 내려가고 가계대출이 빠르게 늘었어요.", "2001~2002년 서울 아파트값이 크게 올랐어요."],
    view: "위기 때 푼 규제·세금 혜택과 낮아진 금리가 겹쳐 회복을 넘어 급등으로 이어졌다는 평가가 많아요." },
  { id: "rmh", name: "노무현", s: "200302", e: "200802", party: "새천년민주당 → 열린우리당", lean: "진보",
    policies: [["2003.10", "10·29 대책: 종합부동산세 도입 예고, 투기지역 대출 강화"], ["2005.8", "8·31 대책: 종부세 강화, 2주택자 양도세 중과"], ["2006.3", "3·30 대책: DTI 처음 도입, 재건축 초과이익 환수"], ["2006.11", "11·15 대책: LTV·DTI 확대"], ["2003~07", "판교·동탄·광교 등 2기 신도시 발표"], ["2007.9", "민간 아파트 분양가상한제 확대 시행"]],
    facts: ["전 세계적으로 금리가 낮고 집값이 오르던 시기였어요.", "강남·분당·목동 등 이른바 '버블세븐' 지역이 크게 올랐어요.", "2기 신도시는 발표 뒤 입주까지 여러 해가 걸렸어요."],
    view: "세금·대출 규제를 여러 번 강화했지만 저금리 유동성과 공급 시차 때문에 수도권 급등을 막지 못했다는 평가가 많아요." },
  { id: "lmb", name: "이명박", s: "200802", e: "201302", party: "한나라당 → 새누리당", lean: "보수",
    policies: [["2008.9", "글로벌 금융위기 (리먼 브러더스 파산)"], ["2008.9", "보금자리주택(그린벨트 일부 해제) 공급 계획"], ["2008", "종부세 완화(1주택 기준 9억), 양도세 완화"], ["2008.11", "강남3구 외 투기지역 해제"]],
    facts: ["금융위기 뒤 경기가 얼어붙었어요.", "2010~2012년 수도권 아파트값이 내렸고, 대출로 산 집 때문에 힘든 '하우스푸어'라는 말이 나왔어요.", "같은 시기 지방 아파트값은 올랐어요."],
    view: "금융위기와 2기 신도시·보금자리 공급이 겹쳐 수도권이 약세였다는 평가가 많아요." },
  { id: "pgh", name: "박근혜", s: "201302", e: "201703", party: "새누리당", lean: "보수",
    policies: [["2013.4", "4·1 대책: 생애최초 취득세 면제, 신규·미분양 양도세 5년 면제"], ["2014.8", "LTV 70%·DTI 60%로 완화"], ["2014.9", "9·1 대책: 재건축 연한 40→30년, 택지개발촉진법 폐지(대규모 택지 지정 중단)"], ["2014~16", "기준금리 여러 번 인하, 2016.6 1.25%"], ["2016.12", "탄핵소추로 직무정지 (2017.3 파면)"]],
    facts: ["대출이 쉬워지고 금리가 내려가며 거래가 살아났어요.", "2015~2016년 분양 물량이 크게 늘었어요."],
    view: "대출 완화와 저금리가 '빚내서 집 사라'는 흐름을 만들어 회복을 이끌었다는 평가가 많아요." },
  { id: "hka", name: "황교안 (권한대행)", s: "201703", e: "201705", party: "국무총리 권한대행", lean: "대행", short: true,
    policies: [["2017.3", "대통령 파면 뒤 조기 대선까지 권한대행"]], facts: [], view: "" },
  { id: "mji", name: "문재인", s: "201705", e: "202205", party: "더불어민주당", lean: "진보",
    policies: [["2017.8", "8·2 대책: 투기과열지구·투기지역 지정, 다주택 양도세 중과, LTV·DTI 40%"], ["2018.9", "9·13 대책: 종부세 강화, 규제지역 2주택 이상 주담대 금지"], ["2018.12", "3기 신도시(남양주 왕숙·하남 교산 등) 발표"], ["2019.12", "12·16 대책: 15억 초과 아파트 주담대 금지"], ["2020.5", "기준금리 0.5% (역대 최저)"], ["2020.7", "임대차 2법(계약갱신청구권·5% 상한) 시행, 7·10 다주택 취득세 중과"], ["2021.2", "2·4 공급대책 (전국 83만 호)"], ["2021.8", "기준금리 인상 시작"]],
    facts: ["코로나19로 전 세계 금리가 내려가고 돈이 많이 풀렸어요.", "2020~2021년 서울 아파트값이 크게 올랐어요.", "3기 신도시는 임기 안에 입주가 거의 없었어요."],
    view: "역대 최저 금리와 유동성, 공급 부족 우려, 규제가 오히려 '똘똘한 한 채' 쏠림을 키웠다는 해석이 함께 나와요. 어느 쪽이 더 컸는지는 의견이 갈려요." },
  { id: "ysy", name: "윤석열", s: "202205", e: "202504", party: "국민의힘", lean: "보수",
    policies: [["2022.7~2023.1", "기준금리 빠른 인상 (1.75% → 3.5%)"], ["2023.1", "1·3 대책: 강남3구·용산 빼고 규제지역 해제, 전매제한 완화"], ["2023.1", "특례보금자리론 출시"], ["2024.1", "신생아 특례대출"], ["2024.8", "8·8 공급대책"], ["2024.9", "스트레스 DSR 2단계"], ["2024.12", "비상계엄 뒤 탄핵소추로 직무정지, 권한대행 체제"], ["2025.3", "강남3구·용산 전체 토지거래허가구역 지정 (권한대행 기간)"], ["2025.4", "파면"]],
    facts: ["2022년 하반기~2023년 초 금리가 빠르게 오르며 집값이 크게 내렸어요.", "2024년 서울 아파트값이 다시 올랐어요."],
    view: "급락은 금리 급등 영향이 컸고, 이후 규제 완화·정책 대출과 공급 부족 우려가 서울 반등을 이끌었다는 평가가 많아요." },
  { id: "hdsc", name: "한덕수·최상목 (권한대행)", s: "202504", e: "202506", party: "권한대행", lean: "대행", short: true,
    policies: [["2025.4", "대통령 파면 뒤 6월 대선까지 권한대행"]], facts: [], view: "" },
  { id: "ljm", name: "이재명", s: "202506", e: null, party: "더불어민주당", lean: "진보",
    policies: [["2025.6", "6·27 대책: 수도권 주담대 최대 6억, 다주택자 수도권 주담대 금지"], ["2025.9", "9·7 공급대책: 수도권 5년간 135만 호 착공 목표, 규제지역 LTV 40%"], ["2025.10", "10·15 대책: 서울 전역·경기 12곳 규제지역·토지거래허가구역, 비싼 집 대출 한도 축소"], ["2026.7", "규제지역 추가 (용인 기흥·화성 동탄·구리)"], ["2026.8", "8·13 공급대책: 수도권 23만 호+α 추가"]],
    facts: ["임기 초 서울 아파트값 오름세가 강했어요.", "대출 규제가 크게 강화됐어요."],
    view: "진행 중인 임기라 평가하기 이르러요." },
];
const eraState = { sel: "ljm" };

function eraStats(H, era, months) {
  const S = Object.fromEntries(H.series.seoulApt?.points || []), K = Object.fromEntries(H.series.korApt?.points || []), R = Object.fromEntries(H.series.rate?.points || []);
  const s = era.s < months[0] ? months[0] : era.s, e = era.e && era.e <= months.at(-1) ? era.e : months.at(-1);
  const yrs = Math.max(1 / 12, (ymNum(e) - ymNum(s)) / 12);
  const ch = (M) => M[s] && M[e] ? (M[e] / M[s] - 1) * 100 : null;
  const cs = ch(S);
  return { s, e, yrs, seoul: cs, kor: ch(K), yr: cs == null ? null : (Math.pow(1 + cs / 100, 1 / yrs) - 1) * 100, r0: R[s], r1: R[e] };
}
const ymNum = (ym) => +ym.slice(0, 4) * 12 + (+ym.slice(4) - 1);

const ERA_EVENTS = [
  ["198904", "1기 신도시 발표", "분당·일산 등 주택 200만 호 계획. 1991년부터 입주가 시작되며 집값이 안정됐어요."],
  ["199711", "외환위기", "IMF 구제금융. 금리가 치솟고 기업이 무너지며 1998년 집값이 크게 내렸어요."],
  ["200310", "10·29 대책", "종합부동산세 도입 예고. 이후 8·31(2005), 3·30(2006) 등 규제가 이어졌어요."],
  ["200809", "글로벌 금융위기", "리먼 브러더스 파산. 수도권 집값이 2010~2012년 약세로 돌아섰어요."],
  ["201409", "9·1 대책", "재건축 연한 단축(40→30년), LTV·DTI 완화(2014.8)와 함께 회복의 계기가 됐어요."],
  ["201708", "8·2 대책", "투기과열지구 지정, 다주택 양도세 중과. 이후 9·13(2018), 12·16(2019)로 강화됐어요."],
  ["202005", "기준금리 0.5%", "코로나19로 역대 최저 금리. 2020~2021년 집값이 크게 올랐어요."],
  ["202207", "금리 빅스텝", "기준금리를 한 번에 0.5%p 올렸어요. 2022 하반기~2023 초 집값이 크게 내렸어요."],
  ["202510", "10·15 대책", "서울 전역·경기 12곳 규제지역·토지거래허가구역, 대출 한도 축소."],
];
const eraView = { real: false, ev: null };
function eraSeries(H, months) {
  const S = Object.fromEntries(H.series.seoulApt.points), K = Object.fromEntries(H.series.korApt?.points || []);
  const C = Object.fromEntries(H.series.cpi?.points || []);
  if (!eraView.real || !H.series.cpi) return { S, K };
  const last = C[months.findLast(m => C[m] != null)];
  const adj = (M) => Object.fromEntries(months.filter(m => M[m] != null && C[m] != null).map(m => [m, M[m] * last / C[m]]));
  return { S: adj(S), K: adj(K) };
}
function eraChart(el, H, months, onPick) {
  const W = Math.max(320, el.clientWidth), small = W < 560, Hh = small ? 270 : 340, m = { l: 40, r: small ? 38 : 50, t: small ? 18 : 48, b: 26 };
  const iw = W - m.l - m.r, ih = Hh - m.t - m.b, n = months.length;
  const { S, K } = eraSeries(H, months), R = Object.fromEntries(H.series.rate?.points || []);
  const vs = months.flatMap(ym => [S[ym], K[ym]]).filter(v => v != null);
  const ticks = niceTicks(0, Math.max(...vs)), y1 = ticks.at(-1);
  const X = (i) => m.l + (i / (n - 1)) * iw, Y = (v) => m.t + ih - (v / y1) * ih, idx = (ym) => Math.max(0, Math.min(n - 1, ymNum(ym) - ymNum(months[0])));
  let svg = `<svg viewBox="0 0 ${W} ${Hh}" height="${Hh}" role="img" aria-label="정권별 서울·전국 아파트 매매가격지수">`;
  ERAS.forEach(er => {
    const a = X(idx(er.s)), b = X(er.e ? idx(er.e) : n - 1), w = b - a;
    if (w <= 0) return;
    const on = er.id === eraState.sel, st0 = eraStats(H, er, months), st = { seoul: S[st0.s] && S[st0.e] ? (S[st0.e] / S[st0.s] - 1) * 100 : st0.seoul };
    svg += `<g class="era${on ? " on" : ""}" data-id="${er.id}"><rect x="${a}" y="${m.t}" width="${w}" height="${ih}" fill="${on ? LEAN_COLOR[er.lean] : LEAN_BG[er.lean]}" opacity="${on ? .16 : 1}"/>`
      + `<line x1="${a}" x2="${a}" y1="${m.t}" y2="${m.t + ih}" stroke="var(--surface)" stroke-width="2"/>`
      + (!small && w > 34 && !er.short ? `<text class="era-name" x="${a + w / 2}" y="${m.t - 26}" text-anchor="middle" style="fill:${LEAN_COLOR[er.lean]}">${esc(er.name)}</text><text class="era-pct" x="${a + w / 2}" y="${m.t - 10}" text-anchor="middle">${st.seoul >= 0 ? "▲" : "▼"}${Math.abs(Math.round(st.seoul))}%</text>` : "")
      + `<rect class="era-hit" x="${a}" y="0" width="${w}" height="${m.t}" fill="transparent"/></g>`;
  });
  svg += `<g class="axis">`;
  for (const t of ticks) svg += `<line class="gridline" x1="${m.l}" x2="${m.l + iw}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end">${t}</text>`;
  months.forEach((ym, i) => { const y = +ym.slice(0, 4); if (ym.endsWith("01") && y % (small ? 10 : 5) === 0) svg += `<text x="${X(i)}" y="${Hh - 6}" text-anchor="middle">${y}</text>`; });
  svg += `<line class="baseline" x1="${m.l}" x2="${m.l + iw}" y1="${m.t + ih}" y2="${m.t + ih}"/></g>`;
  const path = (M) => months.map((ym, i) => M[ym] == null ? "" : `${i && M[months[i - 1]] != null ? "L" : "M"}${X(i).toFixed(1)},${Y(M[ym]).toFixed(1)}`).join("");
  const lines = [["서울", S, "var(--line-seoul)", ""], ["전국", K, "var(--line-kor)", "6 4"]];
  lines.forEach(([, M, c, dash]) => { svg += `<path class="series era-line" d="${path(M)}" stroke="${c}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`; });
  const ends = lines.map(([nm, M]) => ({ nm, y: Y(M[months.at(-1)] ?? 0) })).sort((a, b) => a.y - b.y);
  if (ends[1].y - ends[0].y < 14) ends[1].y = ends[0].y + 14;
  ends.forEach(e => { svg += `<text class="endlabel" x="${m.l + iw + 6}" y="${e.y + 4}">${e.nm}</text>`; });
  ERA_EVENTS.forEach(([ym], k) => {
    const i = idx(ym), v = S[ym] ?? S[months[i]]; if (v == null) return;
    const on = eraView.ev === k, cy = Math.max(m.t + 10, Y(v) - 16);
    svg += `<g class="ev${on ? " on" : ""}" data-k="${k}"><line x1="${X(i)}" x2="${X(i)}" y1="${cy + 8}" y2="${Y(v)}" stroke="var(--text)" stroke-width="1"/><circle cx="${X(i)}" cy="${cy}" r="${small ? 8 : 9}"/><text x="${X(i)}" y="${cy + 4}" text-anchor="middle">${k + 1}</text></g>`;
  });
  svg += `<g class="hover" style="display:none"><line class="cross" y1="${m.t}" y2="${m.t + ih}"/>${lines.map(([, , c]) => `<circle class="dot" r="5" fill="${c}"/>`).join("")}</g>`;
  svg += `<rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" class="hit"/></svg>`;
  el.innerHTML = svg; el.classList.add("chart");
  // 이벤트 원은 hit 영역 위로
  const sv = $("svg", el); sv.querySelectorAll(".ev").forEach(g => sv.appendChild(g));
  const hov = $(".hover", el), hit = $(".hit", el);
  const at = (ev) => { const r = sv.getBoundingClientRect(); return Math.max(0, Math.min(n - 1, Math.round(((ev.clientX - r.left) * (W / r.width) - m.l) / iw * (n - 1)))); };
  const eraOf = (ym) => ERAS.filter(er => er.s <= ym && (!er.e || ym < er.e)).at(-1);
  const unit = eraView.real ? " (물가 반영)" : "";
  hit.addEventListener("mousemove", (ev) => {
    const i = at(ev), ym = months[i], er = eraOf(ym);
    hov.style.display = ""; $(".cross", hov).setAttribute("x1", X(i)); $(".cross", hov).setAttribute("x2", X(i));
    hov.querySelectorAll("circle").forEach((c, k) => { const v = lines[k][1][ym]; c.style.display = v == null ? "none" : ""; if (v != null) { c.setAttribute("cx", X(i)); c.setAttribute("cy", Y(v)); } });
    showTip(`<b>${ym.slice(0, 4)}년 ${+ym.slice(4)}월</b>${er ? ` · ${esc(er.name)}` : ""}<br>서울 아파트 ${S[ym]?.toFixed(1) ?? "-"}${unit}<br>전국 아파트 ${K[ym]?.toFixed(1) ?? "-"}${R[ym] != null ? `<br>기준금리 ${R[ym].toFixed(2)}%` : ""}`, ev.pageX, ev.pageY);
  });
  hit.addEventListener("mouseleave", () => { hov.style.display = "none"; hideTip(); });
  hit.addEventListener("click", (ev) => { const er = eraOf(months[at(ev)]); if (er) onPick(er.id); });
  el.querySelectorAll(".era-hit").forEach(r => r.addEventListener("click", () => onPick(r.parentNode.dataset.id)));
  el.querySelectorAll(".ev").forEach(g => g.addEventListener("click", () => { eraView.ev = eraView.ev === +g.dataset.k ? null : +g.dataset.k; eraChart(el, H, months, onPick); drawEvBox(); }));
}
function drawEvBox() {
  const box = $("#evBox"); if (!box) return;
  const e = eraView.ev == null ? null : ERA_EVENTS[eraView.ev];
  box.innerHTML = e ? `<span class="evn">${eraView.ev + 1}</span><div><b>${e[0].slice(0, 4)}.${+e[0].slice(4)} ${esc(e[1])}</b><p>${esc(e[2])}</p></div>`
    : `<span class="note">그래프의 번호 ①~⑨를 누르면 그때 무슨 일이 있었는지 나와요.</span>`;
}

async function renderEras(app) {
  const H = await load("history.json").catch(() => null);
  if (!H?.series?.seoulApt?.points?.length) { app.innerHTML = `<section class="panel"><div class="empty">아직 긴 집값 자료를 받지 못했어요. 다음 자동 실행 뒤에 보여요.</div></section>`; return; }
  const months = H.series.seoulApt.points.map(p => p[0]);
  const last = months.at(-1), lastTxt = `${last.slice(0, 4)}년 ${+last.slice(4)}월`;
  const rows = ERAS.map(er => ({ er, st: eraStats(H, er, months) })).filter(r => r.st.e > months[0]);
  const fmtR = (v) => v == null ? "-" : v.toFixed(2) + "%";
  app.innerHTML = `
    <section class="panel">
      <div class="glance-hero" style="margin:0 0 10px">${HOUSE_ART}<div><b>정권별 집값</b><p>1986년부터 서울·전국 아파트값이 어떻게 움직였는지 대통령 임기별로 나눠 봤어요. 띠 색은 대통령 소속 정당(여당) 계열로, 보수는 빨강, 진보는 파랑이에요. 위쪽 띠나 표를 누르면 그때 정책과 배경이 나와요.</p></div></div>
      <div class="row legend-row">${["보수", "진보", "대행"].map(l => `<span class="lg"><i style="background:${LEAN_COLOR[l]}"></i>${LEAN_LABEL[l]}</span>`).join("")}<span class="lg"><i class="ln" style="background:var(--line-seoul)"></i>서울 아파트</span><span class="lg"><i class="ln dash"></i>전국 아파트</span></div>
      <div class="row" style="margin:0 0 4px"><div class="seg" id="eraReal"><button class="${eraView.real ? "" : "on"}" data-v="0">그대로</button><button class="${eraView.real ? "on" : ""}" data-v="1"${H.series.cpi ? "" : " disabled"}>물가 반영</button></div><span class="note">물가 반영 = 그때 돈 가치를 지금 돈으로 바꿔 본 값</span></div>
      <div id="eraChart" class="era-canvas"></div>
      <div class="ev-box" id="evBox"></div>
      <div class="era-chips" id="eraChips"></div>
      <p class="note">통계값: KB 아파트 매매가격지수(2022년 1월 = 100, 월별). 100보다 크면 2022년 1월보다 비싸다는 뜻이에요. 실제 거래가가 아니에요. 출처: 한국은행 경제통계시스템(ECOS) 901Y062 · 자료 끝 ${lastTxt} · 받은 시각 ${esc(H.updatedAt || "")}</p>
    </section>
    <section class="panel">
      <h2>기준금리 <span class="tag">통계값</span></h2>
      <div id="rateLong"></div>
      <p class="note">집값과 단위가 달라 따로 그렸어요. 1999년 5월부터 있어요. 출처: 한국은행 ECOS 722Y001</p>
    </section>
    <section class="panel">
      <h2>임기별 아파트값 변화 <span class="tag">통계값으로 계산</span></h2>
      <div class="tbl-wrap"><table class="era-tbl"><thead><tr><th>대통령 (여당)</th><th>기간</th><th class="num">서울</th><th class="num">전국</th><th class="num">서울 1년 평균</th><th class="num">기준금리</th></tr></thead><tbody>
        ${rows.map(({ er, st }) => `<tr class="link${er.id === eraState.sel ? " on" : ""}" data-id="${er.id}"><td><i class="lean-dot" style="background:${LEAN_COLOR[er.lean]}"></i><b>${esc(er.name)}</b><div class="note">${esc(er.party)}</div></td><td class="note">${st.s.slice(0, 4)}.${st.s.slice(4)} ~ ${er.e ? `${st.e.slice(0, 4)}.${st.e.slice(4)}` : "현재"}</td><td class="num">${pctHtml(st.seoul)}</td><td class="num">${pctHtml(st.kor)}</td><td class="num">${st.yrs >= 1 ? pctHtml(st.yr) : `<span class="note">1년 미만</span>`}</td><td class="num note">${st.r0 != null || st.r1 != null ? `${fmtR(st.r0)} → ${fmtR(st.r1)}` : "-"}</td></tr>`).join("")}
      </tbody></table></div>
      <p class="note">취임한 달과 물러난 달(진행 중이면 최신 달)의 지수로 계산했어요. 전두환은 1986년 1월부터만 계산했어요. 물가는 빼지 않은 숫자예요.</p>
    </section>
    <section class="panel" id="eraDetail"></section>
    <section class="panel note-panel"><p class="note"><b>읽을 때 주의</b> · 집값은 금리, 경기, 공급(입주 물량), 세계 경제가 함께 움직여요. 정책 효과는 보통 몇 년 뒤에 나타나서(예: 신도시는 발표 뒤 입주까지 5년 이상), 그 임기 안의 변화를 그 대통령 한 사람 때문이라고 보기 어려워요. '성향'은 소속 정당 계열로 단순히 나눈 거예요.</p></section>`;
  const draw = () => {
    const er = ERAS.find(x => x.id === eraState.sel), st = eraStats(H, er, months);
    $("#eraDetail").innerHTML = `
      <div class="row" style="margin:0 0 8px"><i class="lean-dot" style="background:${LEAN_COLOR[er.lean]}"></i><h2 style="margin:0">${esc(er.name)}</h2><span class="note">${esc(er.party)} · ${LEAN_LABEL[er.lean]}</span><span class="spacer"></span><span class="note">서울 ${pctHtml(st.seoul)} · 전국 ${pctHtml(st.kor)}</span></div>
      <div class="era-cols">
        <div><h3>주요 정책·사건 <span class="tag">사실</span></h3><ul class="era-time">${er.policies.map(([d, t]) => `<li><span class="d">${esc(d)}</span>${esc(t)}</li>`).join("")}</ul></div>
        <div>${er.facts.length ? `<h3>그때 상황 <span class="tag">사실</span></h3><ul class="era-facts">${er.facts.map(f => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
          ${er.view ? `<h3>흔히 꼽는 원인 <span class="tag tag-view">해석</span></h3><p class="era-view">${esc(er.view)}</p>` : ""}</div>
      </div>
      <p class="note">정책 날짜는 정부 발표 기준이에요. 해석은 언론·연구에서 자주 나오는 설명을 요약한 것이고 정답이 아니에요.</p>`;
    app.querySelectorAll(".era-tbl tr[data-id]").forEach(tr => tr.classList.toggle("on", tr.dataset.id === eraState.sel));
  };
  let pick = (id) => { eraState.sel = id; eraChart($("#eraChart"), H, months, (x) => pick(x)); draw(); $("#eraDetail").scrollIntoView({ behavior: "smooth", block: "nearest" }); };
  const chips = () => { $("#eraChips").innerHTML = rows.filter(r => !r.er.short).map(({ er, st }) => `<button class="era-chip${er.id === eraState.sel ? " on" : ""}" data-id="${er.id}"><i style="background:${LEAN_COLOR[er.lean]}"></i>${esc(er.name)} <b>${st.seoul >= 0 ? "▲" : "▼"}${Math.abs(Math.round(st.seoul))}%</b></button>`).join(""); $("#eraChips").querySelectorAll("button").forEach(b => b.onclick = () => pick(b.dataset.id)); };
  const pick0 = pick; pick = (id) => { pick0(id); chips(); };
  eraChart($("#eraChart"), H, months, pick); chips(); drawEvBox();
  $("#eraReal").onclick = (e) => { const b = e.target.closest("button"); if (!b || b.disabled) return; eraView.real = b.dataset.v === "1"; $("#eraReal").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); eraChart($("#eraChart"), H, months, pick); };
  const R = Object.fromEntries(H.series.rate?.points || []), rm = months.filter(ym => ym >= "199905");
  if (rm.length) lineChart($("#rateLong"), { xs: rm, height: 160, series: [{ name: "기준금리", values: rm.map(ym => R[ym] ?? null), color: "var(--cat-1)" }], yFmt: v => v + "%", zeroBase: true, connectGaps: true, yearStep: $("#rateLong").clientWidth < 560 ? 10 : 2, tipRows: i => `<br>기준금리 ${R[rm[i]]?.toFixed(2) ?? "-"}%`, label: "기준금리 추이" });
  draw();
  app.querySelectorAll(".era-tbl tr[data-id]").forEach(tr => tr.onclick = () => pick(tr.dataset.id));
}

// ------------------------------------------------------------------ 화면: 규제 지역 (토허·규제지역 지도와 연표)
const regMapState = { layer: "toheo", sel: "" };
async function renderReg(app) {
  const [map, N] = await Promise.all([fetch("map.json").then(r => r.json()), load("news.json").catch(() => null)]);
  const st = regMapState, today = ymd(new Date());
  const L = REG_DATA.layers, codes = Object.keys(map.regions);
  const cnt = (k) => codes.filter(c => regZones(k, c, today).length).length;
  const nextEnd = Object.values(L).flatMap(l => l.zones).filter(z => z.to && z.to >= today).map(z => z.to).sort()[0];
  const dday = nextEnd ? Math.ceil((new Date(nextEnd) - new Date(today)) / 864e5) : null;
  const recent = (N?.items || []).filter(i => /토지거래허가|토허|규제지역|조정대상|투기과열/.test(i.title)).slice(0, 6);
  app.innerHTML = `
    <section class="cards">
      ${card("토지거래허가구역", cnt("toheo") + "곳", "시군구 기준 · 아파트 살 때 허가")}
      ${card("규제지역", cnt("reg") + "곳", "투기과열지구 + 조정대상지역")}
      ${card("가장 가까운 만료", nextEnd ? nextEnd.replaceAll("-", ".") : "-", dday != null ? `D-${dday} · 그 전에 연장·해제 발표가 나와요` : "")}
      ${card("외국인 허가제", cnt("foreign") + "곳", "외국인이 집 살 때만 해당")}
    </section>
    <section class="panel">
      <div class="row"><h2 style="margin:0">지금 어디가 묶여 있나</h2><span class="spacer"></span>
        <div class="seg" id="regLayer">${Object.entries(L).map(([k, l]) => `<button class="${k === st.layer ? "on" : ""}" data-v="${k}">${l.short === "규제" ? "규제지역" : l.short === "토허" ? "토허구역" : "외국인 허가제"}</button>`).join("")}</div></div>
      <div class="reg-grid"><div id="regMap" class="map-wrap reg-map"></div><div id="regSide"></div></div>
      <p class="note">${REG_DATA.asOf} 기준 · 시군구 단위로 단순하게 칠했어요(일부 동만 지정된 곳은 아래 연표에 적었어요). 출처: 국토교통부·서울시·경기도 발표(연표의 링크). 계약 전에는 꼭 <a href="https://www.eum.go.kr" target="_blank" rel="noopener">토지이음</a>에서 주소로 다시 확인하세요.</p>
    </section>
    <section class="panel">
      <h2>지정·해제 연표 <span class="tag">사실</span></h2>
      <ol class="reg-time">${[...REG_DATA.timeline].reverse().map(([d, k, where, what, src]) => `<li><span class="rt-d">${d.replaceAll("-", ".")}</span><span class="badge rt-${k === "해제" ? "off" : k === "지정" ? "on" : "keep"}">${k}</span><div><b>${esc(where)}</b><p>${esc(what)}${src ? ` <a href="${src}" target="_blank" rel="noopener">출처</a>` : ""}</p></div></li>`).join("")}</ol>
    </section>
    <section class="panel">
      <h2>최근 관련 소식 <span class="note">뉴스 수집에서 자동으로 골라요</span></h2>
      ${recent.length ? recent.map(it => newsItem(it, N, new Date())).join("") : `<div class="empty">최근 토허·규제지역 관련 소식이 없어요</div>`}
      <p class="note">새 지정·해제 발표가 보이면 이 화면의 지도와 연표를 고쳐야 해요. 화면 숫자는 ${REG_DATA.asOf} 기준이에요.</p>
    </section>`;
  const draw = () => {
    const lay = L[st.layer];
    let svg = `<svg viewBox="0 0 ${map.w} ${map.h}" role="img" aria-label="${esc(lay.label)} 지도">`;
    for (const c of codes) { const on = regZones(st.layer, c, today).length; svg += `<path class="rg${c === st.sel ? " sel" : ""}" data-c="${c}" d="${map.regions[c].d}" fill="${on ? lay.color : "var(--nodata)"}"/>`; }
    for (const d of Object.values(map.sido)) svg += `<path class="sido" d="${d}"/>`;
    if (st.sel && map.regions[st.sel]) svg += `<path class="rg sel" d="${map.regions[st.sel].d}" fill="none" style="pointer-events:none"/>`;
    $("#regMap").innerHTML = svg + "</svg>";
    $("#regMap").querySelectorAll(".rg").forEach(p => p.onclick = () => { st.sel = p.dataset.c; draw(); });
    const c = st.sel;
    $("#regSide").innerHTML = `
      <div class="reg-legend"><span><i style="background:${lay.color}"></i>${esc(lay.label)}</span><span><i style="background:var(--nodata)"></i>해당 없음</span></div>
      <p class="reg-mean"><b>쉽게 말하면</b>${esc(lay.mean)}</p>
      ${c ? `<h3 style="margin-top:14px">${esc(regionName(c))}</h3>${regBadges(c, true)}` : `<p class="note">지도에서 지역을 누르면 그곳에 걸린 규제를 모두 보여줘요.</p>`}
      <p class="note"><a href="#/terms">용어 사전</a>에서 토지거래허가구역·규제지역을 더 쉽게 볼 수 있어요.</p>`;
  };
  draw();
  $("#regLayer").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st.layer = b.dataset.v; $("#regLayer").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); draw(); };
}
// 지역 하나에 걸린 규제 표시 (단지 상세·규제 지도에서 같이 씀)
function regBadges(code, detail) {
  const today = ymd(new Date()), rows = [];
  for (const [k, l] of Object.entries(REG_DATA.layers)) for (const z of regZones(k, code, today)) rows.push([k, l, z]);
  if (!rows.length) return detail ? `<p class="note">지금 걸린 규제가 없어요 (비규제지역).</p>` : "";
  if (!detail) return `<span class="reg-pills">${rows.filter(r => r[0] !== "foreign").map(([k, l, z]) => `<a class="reg-pill rp-${k}" href="#/reg" title="${esc(l.label)} · ${z.from}부터${z.to ? ` ${z.to}까지` : ""}">${k === "toheo" ? "토허구역 · 실거주 의무" : "규제지역 · LTV 40%"}</a>`).join("")}</span>`;
  return `<ul class="reg-list">${rows.map(([k, l, z]) => `<li><span class="reg-dot" style="background:${l.color}"></span><div><b>${esc(l.label)}</b><div class="note">${esc(z.what)} · ${z.from.replaceAll("-", ".")}부터 ${z.to ? z.to.replaceAll("-", ".") + "까지" : "(기한 없음, 반기마다 검토)"}${z.note ? ` · ${esc(z.note)}` : ""}</div></div></li>`).join("")}</ul>`;
}

// ------------------------------------------------------------------ 화면: 정부 정책 대출 (디딤돌·보금자리·버팀목·신생아 특례)
// 조건은 2026-12 기준으로 은행·기금 상품안내를 모아 정리한 '대략적인 값'이에요. 자주 바뀌니 신청 전 기금e든든·한국주택금융공사에서 꼭 확인.
const POLICY_AS_OF = "2026-12-22";
const POLICY = [
  { id: "didim", kind: "buy", name: "디딤돌대출 (생애최초·신혼·일반)", who: "주택도시기금", link: "https://enhuf.molit.go.kr",
    rate: [2.85, 4.15], note: "소득·만기에 따라 금리가 달라지고, 청약통장·자녀 등 우대금리로 더 내려가요(최저 1.5%).",
    check: (u) => {
      const nw = u.newlywed, kids2 = u.kids >= 2, first = u.first;
      const inc = nw ? 8500 : (first || kids2) ? 7000 : 6000, priceCap = (nw || kids2) ? 60000 : 50000, cap = (nw || kids2) ? 32000 : first ? 24000 : 20000;
      const ltv = first && !u.capital ? 80 : 70;
      const pref = u.kids >= 3 ? 0.7 : u.kids === 2 ? 0.5 : u.kids === 1 ? 0.3 : (first || nw) ? 0.2 : 0;
      return { pref, prefWhy: u.kids ? `자녀 ${u.kids}명 우대` : first ? "생애최초 우대" : nw ? "신혼 우대" : "", reasons: [[!u.owner, "무주택 세대주"], [u.income <= inc, `부부 합산 소득 ${won(inc)} 이하${nw ? " (신혼)" : first ? " (생애최초)" : kids2 ? " (2자녀 이상)" : ""}`],
        [u.asset <= 51100, "순자산 5억 1,100만 원 이하"], [u.price <= priceCap, `집값 ${won(priceCap)} 이하`], [u.small, "전용 85㎡ 이하"]],
        cap, ltv, label: [first && "생애최초", nw && "신혼부부", kids2 && "2자녀 이상"].filter(Boolean).join(" · ") + " 조건" || "일반 조건", ltvWhy: first ? (u.capital ? "생애최초 80%지만 수도권은 70%" : "생애최초 80%") : "",
        cut: u.capital && !(u.income <= 4000 && u.price <= 30000) ? roomDeduct(u.sgg) : 0 };
    } },
  { id: "babyBuy", kind: "buy", name: "신생아 특례 디딤돌", who: "주택도시기금", link: "https://enhuf.molit.go.kr",
    rate: [1.8, 4.5], note: "특례 금리는 5년 동안이고, 그 뒤 아이를 더 낳으면 연장돼요.",
    check: (u) => ({ reasons: [[!u.owner, "무주택 세대주"], [u.baby, "2년 안에 아이를 낳았거나 입양(2023년 이후 출생)"], [u.income <= (u.dual ? 20000 : 13000), `부부 합산 소득 ${u.dual ? "2억 (맞벌이)" : "1억 3,000만"} 이하`],
      [u.asset <= 51100, "순자산 5억 1,100만 원 이하"], [u.price <= 90000, "집값 9억 이하"], [u.small, "전용 85㎡ 이하"]], cap: 40000, ltv: 70 }) },
  { id: "bogeum", kind: "buy", name: "보금자리론", who: "한국주택금융공사", link: "https://www.hf.go.kr",
    rate: [5.0, 5.3], note: "만기 내내 금리가 그대로인 고정금리예요. 금리는 매달 바뀌어요(2026년 12월 공시 기준).",
    check: (u) => {
      const inc = u.kids >= 2 ? 10000 : u.kids === 1 ? 9000 : u.newlywed ? 8500 : 7000;
      const cap = u.first ? 42000 : u.kids >= 3 ? 40000 : 36000, ltv = u.first && !u.capital && !u.reg ? 80 : 70;
      return { reasons: [[true, "무주택 또는 1주택(기존 집 처분 조건)"], [u.income <= inc, `부부 합산 소득 ${won(inc)} 이하`], [u.price <= 60000, "집값 6억 이하"]], cap, ltv,
        label: u.first ? "생애최초 조건 (한도 4억 2,000만)" : "", ltvWhy: u.first ? (u.capital || u.reg ? "생애최초 80%지만 수도권·규제지역은 70%" : "생애최초 80%") : "" };
    } },
  { id: "bank", kind: "buy", name: "은행 주택담보대출", who: "시중 은행", link: "#/money",
    rate: null, note: "정책 대출이 안 되면 보통 이걸 써요. 은행이 자체 한도를 더 낮게 정하기도 해요(국민은행은 구입 자금 3억까지, 2026-12-09 기사 기준). DSR 40%(소득 기준)도 함께 걸려서 실제 한도는 '자금·대출 계산'에서 확인하세요.",
    check: (u) => { const ltv = u.first ? 70 : u.reg ? 40 : 70, cap = loanCap(u.price)[0];
      return { reasons: [[true, "누구나 (소득·신용 심사)"], [!u.owner || true, u.owner ? "1주택자는 기존 집 처분 조건" : "무주택"]], cap, ltv,
        label: u.first ? "생애최초 LTV 70%" : u.reg ? "규제지역 LTV 40%" : "", ltvWhy: u.first ? (u.reg ? "규제지역이어도 생애최초는 70%" : "생애최초 70%") : u.reg ? "규제지역 40%" : "" }; } },
  { id: "butim", kind: "rent", name: "버팀목 전세대출", who: "주택도시기금", link: "https://enhuf.molit.go.kr",
    rate: [2.5, 3.5], note: "보증금의 80%까지 빌려줘요.",
    check: (u) => ({ reasons: [[!u.owner, "무주택 세대주"], [u.income <= 5000, "부부 합산 소득 5,000만 이하"], [u.asset <= 34500, "순자산 3억 4,500만 원 이하"], [u.deposit <= (u.capital ? 30000 : 20000), `보증금 ${u.capital ? "3억(수도권)" : "2억"} 이하`]], cap: u.capital ? 12000 : 8000, ltv: 80 }) },
  { id: "youth", kind: "rent", name: "청년 전용 버팀목", who: "주택도시기금", link: "https://enhuf.molit.go.kr",
    rate: [2.2, 3.3], note: "만 25세 미만 단독 세대주는 한도가 1억 2,000만이에요.",
    check: (u) => ({ reasons: [[!u.owner, "무주택 세대주"], [u.age >= 19 && u.age <= 34, "만 19~34세"], [u.income <= (u.newlywed ? 7500 : 5000), `소득 ${u.newlywed ? "7,500만" : "5,000만"} 이하`], [u.asset <= 34500, "순자산 3억 4,500만 원 이하"], [u.deposit <= 30000, "보증금 3억 이하"]], cap: u.age < 25 ? 12000 : 15000, ltv: 80 }) },
  { id: "nwRent", kind: "rent", name: "신혼부부 전용 버팀목", who: "주택도시기금", link: "https://enhuf.molit.go.kr",
    rate: [1.9, 3.3], note: "결혼 7년 이내 또는 3개월 안에 결혼 예정이면 돼요.",
    check: (u) => ({ reasons: [[!u.owner, "무주택 세대주"], [u.newlywed, "결혼 7년 이내 (또는 결혼 예정)"], [u.income <= 7500, "부부 합산 소득 7,500만 이하"], [u.asset <= 34500, "순자산 3억 4,500만 원 이하"], [u.deposit <= (u.capital ? 40000 : 30000), `보증금 ${u.capital ? "4억(수도권)" : "3억"} 이하`]], cap: u.capital ? 25000 : 16000, ltv: 80 }) },
  { id: "babyRent", kind: "rent", name: "신생아 특례 버팀목", who: "주택도시기금", link: "https://enhuf.molit.go.kr",
    rate: [1.3, 4.3], note: "특례 금리는 4년 동안이에요.",
    check: (u) => ({ reasons: [[!u.owner, "무주택 세대주"], [u.baby, "2년 안에 아이를 낳았거나 입양"], [u.income <= (u.dual ? 20000 : 13000), `소득 ${u.dual ? "2억 (맞벌이)" : "1억 3,000만"} 이하`], [u.asset <= 34500, "순자산 3억 4,500만 원 이하"], [u.deposit <= (u.capital ? 50000 : 40000), `보증금 ${u.capital ? "5억(수도권)" : "4억"} 이하`]], cap: 24000, ltv: 80 }) },
];
const polState = { kind: "buy", sgg: "11440", price: 50000, deposit: 25000, income: 6000, asset: 30000, age: 32, newlywed: false, dual: false, kids: 0, baby: false, first: true, owner: false, small: true };
const p0id = (p) => p.id;
function annuity(p, r, years) { const i = r / 100 / 12, n = years * 12; return i ? p * i / (1 - Math.pow(1 + i, -n)) : p / n; }
let bankRate = 4.5;
async function renderPolicy(app) {
  const N = await load("news.json").catch(() => null), mp = N?.indicators?.mortgage?.points?.at(-1); if (mp) bankRate = +mp[1];
  const st = Object.assign(polState, JSON.parse(localStorage.getItem("policy-v1") || "{}"));
  const regionOpts = ["서울", "경기", "인천"].map(s => `<optgroup label="${s}">` + Object.entries(LATEST.regionNames)
    .filter(([c]) => sidoOf(c) === s && !["28110", "28140", "28260", "41190", "41590"].includes(c))
    .sort((a, b) => a[1].localeCompare(b[1], "ko")).map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join("") + `</optgroup>`).join("");
  const num = (id, label, val, unit, hint, step = 1) => `<label class="f"><span>${label}</span><span class="inp"><input type="number" id="${id}" value="${val}" step="${step}" min="0"><em>${unit}</em></span>${hint ? `<small>${hint}</small>` : ""}</label>`;
  const chk = (id, label, on) => `<label class="f chk"><input type="checkbox" id="${id}"${on ? " checked" : ""}> ${label}</label>`;
  app.innerHTML = `
    <section class="panel">
      <div class="glance-hero" style="margin:0 0 6px">${HOUSE_ART}<div><b>정부 정책 대출 찾기</b><p>내 조건을 넣으면 디딤돌·보금자리·버팀목·신생아 특례 중에 받을 수 있는 대출과 대략적인 한도·금리·월 상환액을 보여줘요. 아래에는 고른 지역이 규제지역·토허구역일 때 대출이 어떻게 달라지는지도 정리했어요.</p></div></div>
    </section>
    <div class="money">
      <section class="panel">
        <div class="seg" id="pKind" style="margin-bottom:14px"><button data-v="buy" class="${st.kind === "buy" ? "on" : ""}">집 살 때 (구입)</button><button data-v="rent" class="${st.kind === "rent" ? "on" : ""}">전세 구할 때</button></div>
        <div class="form">
          <label class="f"><span>지역</span><select id="pSgg">${regionOpts}</select><small id="pRegTxt"></small></label>
          ${st.kind === "buy" ? num("pPrice", "집값", st.price, "만원", "", 1000) : num("pDeposit", "전세 보증금", st.deposit, "만원", "", 1000)}
          ${num("pIncome", "부부 합산 연소득", st.income, "만원", "세전, 작년 기준", 100)}
          ${num("pAsset", "순자산", st.asset, "만원", "가진 재산 − 빚 (집·차·예금 등)", 1000)}
          ${num("pAge", "나이 (만)", st.age, "세", "", 1)}
          ${num("pKids", "미성년 자녀 수", st.kids, "명", "", 1)}
          ${chk("pNew", "결혼 7년 이내 (또는 결혼 예정)", st.newlywed)}
          ${chk("pDual", "맞벌이", st.dual)}
          ${chk("pBaby", "2년 안에 아이를 낳음·입양", st.baby)}
          ${chk("pFirst", "생애 처음 집을 삼 (세대원 모두 집을 가진 적 없음)", st.first)}
          ${chk("pOwner", "지금 집이 있음 (세대 기준)", st.owner)}
          ${chk("pSmall", "전용 85㎡ 이하", st.small)}
        </div>
      </section>
      <div><section class="panel" id="pPerks"></section><section class="panel" id="pResult"></section></div>
    </div>
    <section class="panel" id="pReg"></section>
    <p class="note">${POLICY_AS_OF} 기준으로 은행·기금 상품안내를 모아 정리한 <b>대략적인 값</b>이에요. 정책 대출 조건은 자주 바뀌고 실제 한도는 DTI·신용·담보 심사로 줄 수 있어요. 신청 전 <a href="https://enhuf.molit.go.kr" target="_blank" rel="noopener">주택도시기금(기금e든든)</a>·<a href="https://www.hf.go.kr" target="_blank" rel="noopener">한국주택금융공사</a>에서 꼭 확인하세요. 월 상환액은 금리 범위의 가운데 값으로 계산했어요(구입 30년 원리금균등, 전세는 이자만).</p>`;
  $("#pSgg").value = st.sgg;
  const draw = () => {
    const v = (id) => +($(id)?.value || 0);
    Object.assign(st, { sgg: $("#pSgg").value, income: v("#pIncome"), asset: v("#pAsset"), age: v("#pAge"), kids: v("#pKids"), newlywed: $("#pNew").checked, dual: $("#pDual").checked,
      baby: $("#pBaby").checked, first: $("#pFirst").checked, owner: $("#pOwner").checked, small: $("#pSmall").checked });
    if ($("#pPrice")) st.price = v("#pPrice"); if ($("#pDeposit")) st.deposit = v("#pDeposit");
    localStorage.setItem("policy-v1", JSON.stringify(st));
    const today = ymd(new Date()), toheo = regZones("toheo", st.sgg, today).length > 0, reg = REGULATED.has(st.sgg);
    const u = { ...st, capital: true, reg, toheo };
    $("#pRegTxt").textContent = [reg ? "규제지역" : "비규제", toheo ? "토지거래허가구역" : ""].filter(Boolean).join(" · ");
    const base = st.kind === "buy" ? st.price : st.deposit;
    const rows = POLICY.filter(p => p.kind === st.kind).map(p0 => { const p = p0.rate ? p0 : { ...p0, rate: [bankRate, bankRate] }; const c = p.check(u); const ok = c.reasons.every(r => r[0]); const amt = Math.max(0, Math.min(c.cap, Math.floor(base * c.ltv / 100) - (c.cut || 0))); const mid = Math.max(1.5, (p.rate[0] + p.rate[1]) / 2 - (c.pref || 0));
      return { p, c, ok, amt, mid, pay: st.kind === "buy" ? annuity(amt, mid, 30) : amt * mid / 100 / 12 }; }).sort((a, b) => b.ok - a.ok || b.amt - a.amt);
    const okN = rows.filter(r => r.ok).length;
    $("#pResult").innerHTML = `<h2>받을 수 있는 대출 <span class="note">${okN}개</span></h2>
      ${rows.map(({ p, c, ok, amt, mid, pay }) => `<article class="pol${ok ? " ok" : ""}">
        <div class="row" style="margin:0"><b class="pol-name">${esc(p.name)}</b>${c.label ? `<span class="note">${c.label}</span>` : ""}<span class="spacer"></span><span class="badge ${ok ? "b-ok" : "b-no"}">${ok ? "조건 맞음" : "조건 안 맞음"}</span></div>
        <div class="pol-nums"><div><span>최대</span><b>${won(amt)}</b><small>상품 한도 ${won(c.cap)} · ${st.kind === "buy" ? "집값" : "보증금"}의 ${c.ltv}%${c.ltvWhy ? ` (${esc(c.ltvWhy)})` : ""}${c.cut ? ` − 방 공제 ${won(c.cut)}` : ""}</small></div>
          <div><span>금리</span><b>${p.rate[0] === p.rate[1] ? `약 ${p.rate[0]}` : `${p.rate[0]}~${p.rate[1]}`}%</b><small>${esc(p.who)}${p0id(p) === "bank" ? " 평균 (한국은행)" : ""}${c.pref ? ` · ${esc(c.prefWhy)} −${c.pref}%p` : ""}</small></div>
          <div><span>${st.kind === "buy" ? "월 상환" : "월 이자"}</span><b>${won(Math.round(pay))}</b><small>${mid.toFixed(2)}% 기준</small></div></div>
        <ul class="pol-why">${c.reasons.map(([y, t]) => `<li class="${y ? "y" : "n"}">${y ? "✓" : "✕"} ${esc(t)}</li>`).join("")}</ul>
        ${c.cut ? `<p class="note">방 공제: 수도권 아파트는 세입자가 먼저 받을 수 있는 소액보증금만큼을 한도에서 빼요. 지역 구분은 어림이라 은행에서 확인하세요. 신생아 특례나 연소득 4,000만 이하·집값 3억 이하면 빼지 않아요.</p>` : ""}
        <p class="note">${esc(p.note)} <a href="${p.link}" target="_blank" rel="noopener">신청·자세히</a></p></article>`).join("")}`;
    $("#pReg").innerHTML = regLoanHtml(st.sgg, reg, toheo);
    $("#pPerks").innerHTML = perksHtml(st, reg);
  };
  draw();
  app.querySelectorAll("input, select").forEach(el => el.addEventListener("input", draw));
  $("#pKind").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; st.kind = b.dataset.v; localStorage.setItem("policy-v1", JSON.stringify(st)); renderPolicy(app); };
}
// 내 조건으로 받을 수 있는 우대 혜택 모음 (생애최초·신혼·자녀·출산)
function perksHtml(st, reg) {
  const P = [];
  if (st.first) P.push(["생애최초", [
    ["은행 주담대 LTV 70%", reg ? "규제지역(보통 40%)에서도 70%까지 돼요. 다만 수도권 한도(6억, 15억 초과 4억, 25억 초과 2억)는 그대로예요." : "집값의 70%까지 빌릴 수 있어요(수도권 최대 6억)."],
    ["디딤돌 생애최초", "소득 7,000만 이하까지, 한도 2억 4,000만, LTV 80%(수도권 70%), 우대금리 −0.2%p"],
    ["보금자리론 생애최초", "한도 4억 2,000만, LTV 80%(수도권·규제지역 70%)"],
    ["취득세 감면", "12억 이하 집이면 취득세에서 최대 200만 원 빼 줘요(출산 가구는 더 큼). 3개월 안에 전입해야 해요."],
    ["청약 생애최초 특별공급", "세대원 모두 집을 가진 적 없고 5년 이상 소득세를 냈으면 추첨으로 따로 뽑아요."]]]);
  if (st.newlywed) P.push(["신혼부부", [["디딤돌 신혼", "소득 8,500만 이하, 집값 6억 이하, 한도 3억 2,000만"], ["보금자리 신혼", "소득 8,500만 이하"], ["신혼부부 전용 버팀목", "소득 7,500만 이하, 수도권 보증금 4억 이하, 한도 2억 5,000만"], ["청약 신혼부부 특별공급", "결혼 7년 이내 무주택 부부"]]]);
  if (st.kids) P.push([`자녀 ${st.kids}명`, [["디딤돌 우대금리", `−${st.kids >= 3 ? 0.7 : st.kids === 2 ? 0.5 : 0.3}%p${st.kids >= 2 ? ", 소득 7,000만·집값 6억·한도 3억 2,000만까지" : ""}`], ["보금자리 소득 기준", `${st.kids >= 2 ? "1억" : "9,000만"} 이하로 올라가요`]].concat(st.kids >= 2 ? [["청약 다자녀 특별공급", "미성년 자녀 2명 이상"]] : [])]);
  if (st.baby) P.push(["2년 안 출산", [["신생아 특례 디딤돌", "소득 1억 3,000만(맞벌이 2억) 이하, 집값 9억 이하, 한도 4억, 1.8~4.5%"], ["신생아 특례 버팀목", "수도권 보증금 5억 이하, 한도 2억 4,000만, 1.3~4.3%"], ["청약 신생아 특별공급", "2년 안 출산 가구 우선"]]]);
  return `<h2>내가 받을 수 있는 우대 <span class="note">왼쪽 체크로 바뀌어요</span></h2>` + (P.length ? P.map(([t, xs]) => `<div class="perk"><b class="perk-t">${t}</b><ul>${xs.map(([k, v]) => `<li><b>${k}</b> ${v}</li>`).join("")}</ul></div>`).join("")
    : `<p class="note">생애최초·신혼·자녀·출산 중 해당되는 걸 체크하면 받을 수 있는 우대를 모아 보여줘요.</p>`);
}
// 규제지역·토허구역에 따라 바뀌는 대출 규칙 (계산기와 같은 REG_DATA 사용)
function regLoanHtml(sgg, reg, toheo) {
  const name = regionName(sgg), z = regZones("toheo", sgg)[0];
  const row = (k, a, b, on) => `<tr><td>${k}</td><td class="${on ? "" : "cur"}">${a}</td><td class="${on ? "cur" : ""}">${b}</td></tr>`;
  return `<h2>${esc(name)}에서는 대출이 이렇게 달라져요</h2>
    <div class="reg-pills" style="margin:0 0 10px">${reg ? `<span class="reg-pill rp-reg">규제지역</span>` : `<span class="reg-pill rp-reg">비규제지역</span>`}${toheo ? `<span class="reg-pill rp-toheo">토지거래허가구역 · ${z?.to ? z.to.replaceAll("-", ".") + "까지" : ""}</span>` : ""}</div>
    <div class="tbl-wrap"><table class="reg-cmp"><thead><tr><th></th><th>비규제지역</th><th>규제지역 (지금 ${reg ? "여기" : "아님"})</th></tr></thead><tbody>
      ${row("은행 주담대 LTV", "70% (생애최초 70%)", "40% (생애최초 70%)", reg)}
      ${row("수도권 주담대 최대", "6억, 집값 15억 넘으면 4억 · 25억 넘으면 2억", "똑같아요", reg)}
      ${row("스트레스 DSR 가산", "수도권 3.0%p", "3.0%p", reg)}
      ${row("1주택자 전세대출 이자", "—", "DSR에 포함 (10·15 대책)", reg)}
      ${row("정책 대출 생애최초 LTV", "80%까지 가능", "70% (수도권 전체도 70%)", reg)}
    </tbody></table></div>
    <h3 style="margin-top:16px">${toheo ? "이곳은 토지거래허가구역이라 추가로" : "토지거래허가구역이라면 추가로"}</h3>
    <ul class="reg-rules">
      <li><b>먼저 허가</b>를 받아야 계약할 수 있어요. 구청 허가에 보통 2주 안팎 걸려요.</li>
      <li><b>2년 실거주 의무</b>가 생겨요. 그래서 <b>전세 낀 집을 사서 세입자 보증금으로 잔금 치르기(갭투자)</b>가 안 돼요. 잔금은 내 돈과 주담대로만 마련해야 해요.</li>
      <li>주담대를 받으면 <b>6개월 안에 전입</b>해야 해요(수도권·규제지역 공통, 6·27 대책).</li>
      <li>외국인은 별도 허가제(4개월 안 입주, 2년 거주)가 적용돼요.</li>
    </ul>
    <p class="note">규제 정보는 '뉴스 → 규제 지역' 화면과 같은 목록을 써요(${REG_DATA.asOf} 기준). <a href="#/reg">규제 지역 지도 보기</a> · <a href="#/money/${esc(sgg)}">이 지역으로 자금 계산</a></p>`;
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
    else if (page === "public") await renderPublic(app);
    else if (page === "news") await renderNews(app);
    else if (page === "money") await renderMoney(app, a, b);
    else if (page === "rent") await renderRent(app);
    else if (page === "top") await renderTop(app);
    else if (page === "trades") renderTrades(app, a);
    else if (page === "explore") await renderExplore(app, a);
    else if (page === "map") await renderMapPage(app, a);
    else if (page === "schools") await renderSchools(app, a);
    else if (page === "guide") renderGuide(app);
    else if (page === "terms") await renderTerms(app);
    else if (page === "eras") await renderEras(app);
    else if (page === "reg") await renderReg(app);
    else if (page === "policy") await renderPolicy(app);
    else if (page === "ranking") await renderRanking(app);
    else if (page === "regions") await renderRegions(app, a);
    else if (page === "c") await renderComplex(app, a, b);
    else await renderHome(app);
  } catch (err) {
    console.error(err);
    const net = err instanceof TypeError && /load failed|failed to fetch|networkerror/i.test(err.message);
    app.innerHTML = `<section class="panel"><div class="empty">${net ? "인터넷 연결이 잠깐 끊겨 자료를 받지 못했어요" : `데이터를 불러오지 못했어요 (${esc(err.message)})`}<br><button class="btn" id="retry" style="margin-top:12px">다시 시도</button></div></section>`;
    $("#retry").onclick = () => { app.innerHTML = `<section class="panel"><div class="empty">불러오는 중…</div></section>`; route(); };
  }
  if (page !== "c") window.scrollTo(0, 0);
}

load("latest.json").then(d => {
  LATEST = d;
  TRADES = unpackLatest(d);
  const hist = ` · ${sinceTxt()} 자료 보관${d.missingMonths?.length ? " (채우는 중)" : ""}`;
  $("#meta").textContent = `실거래 ${d.generatedAt}까지 · 최근 3개월 거래 ${d.summary.total.toLocaleString()}건${hist}`;
  { // 실거래를 제대로 못 받았으면 위쪽에 알려줘요
    const gap = Math.floor((Date.now() - new Date(d.tradeDay + "T00:00:00+09:00")) / 864e5);
    const msg = gap >= 2 ? `⚠️ 실거래가 ${gap}일째 새로 안 들어왔어요. 지금 보이는 실거래는 ${fmtDate(d.tradeDay)}까지예요. 자동 수집이 멈췄을 수 있어요(GitHub 이슈 '집봄 자동 수집 점검'에 알림이 가요).`
      : !d.tradesOk ? `⚠️ 공공데이터 서버가 응답하지 않아 마지막 수집에서 새 실거래를 받지 못했어요. 지금 보이는 실거래는 ${fmtDate(d.tradeDay)}까지예요. 다음 수집(오전 6시 30분, 오후 6시)에 다시 시도해요.` : "";
    if (msg && !$("#staleBar")) $("#strip").insertAdjacentHTML("beforebegin", `<div id="staleBar" class="stale-bar">${msg}</div>`);
  }
  $("#src").textContent = d.source;
  window.addEventListener("hashchange", route);
  setupSearch();
  renderStrip();
  loadCpi().then(route);
}).catch((e) => {
  console.error(e);
  const off = !navigator.onLine;
  $("#meta").textContent = off ? "인터넷이 연결되지 않았어요" : "데이터를 불러오지 못했어요";
  $("#app").innerHTML = `<section class="panel"><div class="empty">${off ? "인터넷 연결이 없고 저장된 자료도 없어요. 연결한 뒤 다시 열어 주세요." : "데이터를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요. 처음 설치했다면 첫 수집이 끝나야 보여요."}<br><button class="btn" style="margin-top:12px" onclick="location.reload()">다시 시도</button></div></section>`;
});
