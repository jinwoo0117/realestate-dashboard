"use strict";
// ------------------------------------------------------------------ 돈 계산 (대출·세금)
// 화면과 상관없는 계산만 모은 파일이에요. 규칙이 바뀌면 여기만 고치고 `node --test tests/`로 확인하세요.
// 금액 단위는 모두 만원이에요.
const RULES_AS_OF = "2026-12-22";
const HOLD = { none: "무주택", first: "무주택 · 생애최초", one: "1주택 (기존 집을 팔 예정)", keep: "1주택 (기존 집도 계속 보유)", multi: "2주택 이상" };
// 이 집을 산 뒤의 주택 수. '팔 예정'은 기존 집을 처분한 뒤로 봐요.
const homesAfter = (hold) => hold === "multi" ? 3 : hold === "keep" ? 2 : 1;

// 주담대 한도 규칙. 이 대시보드는 수도권만 다뤄서 수도권 규칙을 늘 적용해요. reg = 규제지역인지
function loanRules(price, reg, hold, income) {
  let ltv, why;
  if (hold === "multi" || hold === "keep") { ltv = 0; why = "수도권에서 집이 있는 사람이 기존 집을 팔지 않고 더 사는 주담대는 막혀 있어요"; }
  else if (hold === "first") { ltv = 70; why = "생애최초는 지역과 관계없이 LTV 70%"; }
  else if (reg && income <= 9000 && price <= 80000 && hold === "none") { ltv = 60; why = "규제지역 서민·실수요자(부부합산 9천만원 이하, 8억 이하 주택)는 60%"; }
  else if (reg) { ltv = 40; why = "규제지역 LTV 40%"; }
  else { ltv = 70; why = "비규제 지역 LTV 70%"; }
  const [cap, capWhy] = loanCap(price);
  return { reg, ltv, why, cap, capWhy };
}
function loanCap(price) { // 수도권·규제지역 주담대 최대 금액 (10·15 대책: 집값에 따라 달라요)
  if (price > 250000) return [20000, "수도권·규제지역 25억 초과 주택은 최대 2억"];
  if (price > 150000) return [40000, "수도권·규제지역 15억 초과 주택은 최대 4억"];
  return [60000, "수도권·규제지역 주담대는 최대 6억"];
}
const payment = (loan, ratePct, years) => { // 원리금균등 월 상환액
  const r = ratePct / 100 / 12, n = years * 12;
  return r === 0 ? loan / n : loan * r / (1 - Math.pow(1 + r, -n));
};
const loanFromPayment = (pay, ratePct, years) => { const r = ratePct / 100 / 12, n = years * 12; return r === 0 ? pay * n : pay * (1 - Math.pow(1 + r, -n)) / r; };

// 취득세. homes = 이 집까지 합친 주택 수, reg = 조정대상지역인지, big = 전용 85㎡ 초과
function acqTax(price, big, first, homes = 1, reg = false) {
  const heavy = homes >= 4 || (homes === 3 && reg) ? 12 : homes === 3 || (homes === 2 && reg) ? 8 : 0;
  const eok = price / 10000;
  let rate = heavy || (eok <= 6 ? 1 : eok <= 9 ? eok * 2 / 3 - 3 : 3);
  rate = Math.round(rate * 100) / 100;
  const tax = price * rate / 100, edu = heavy ? price * 0.004 : tax * 0.1;
  const rural = big ? price * (heavy === 12 ? 0.01 : heavy === 8 ? 0.006 : 0.002) : 0;
  const relief = first && price <= 120000 ? Math.min(200, tax) : 0;
  return { rate, heavy: heavy > 0, tax, edu, rural, relief, total: tax + edu + rural - relief };
}
function brokerFee(price) { // 매매 중개보수 상한 (부가세 별도)
  if (price < 5000) return Math.min(price * 0.006, 25);
  if (price < 20000) return Math.min(price * 0.005, 80);
  if (price < 90000) return price * 0.004;
  if (price < 120000) return price * 0.005;
  if (price < 150000) return price * 0.006;
  return price * 0.007;
}

// p.reg = 규제지역인지, p.bankCap = 은행이 스스로 정한 한도(없으면 0)
function moneyCalc(p) {
  const L = loanRules(p.price, p.reg, p.hold, p.income);
  if (p.bankCap > 0 && p.bankCap < L.cap) { L.cap = p.bankCap; L.capWhy = "직접 넣은 은행 자체 한도"; }
  const byLtv = p.price * L.ltv / 100;
  const dsrRate = p.rate + p.stress;
  const room = Math.max(0, p.income * p.dsr / 100 - p.debt) / 12; // 월 원리금 여유
  const byDsr = loanFromPayment(room, dsrRate, p.years);
  const loan = Math.max(0, Math.floor(Math.min(byLtv, L.cap, byDsr)));
  const bind = loan === 0 && L.ltv === 0 ? "ltv" : [["ltv", byLtv], ["cap", L.cap], ["dsr", byDsr]].sort((a, b) => a[1] - b[1])[0][0];
  const tax = acqTax(p.price, p.big, p.hold === "first", homesAfter(p.hold), p.reg);
  const fee = brokerFee(p.price) * 1.1;
  const cost = tax.total + fee + p.etc;
  const need = p.price - loan + cost;
  return { L, byLtv, byDsr, loan, bind, tax, fee, cost, need, short: need - p.cash, monthly: payment(loan, p.rate, p.years) };
}
function maxPrice(p) { // 가진 현금으로 살 수 있는 가장 비싼 집
  // 15억·25억을 넘는 순간 대출 한도가 확 줄어서 '살 수 있음'이 끊겨요. 구간마다 따로 찾아 가장 비싼 값을 골라요.
  let best = 0;
  for (const [from, to] of [[0, 60000], [60000, 80000], [80000, 90000], [90000, 120000], [120000, 150000], [150000, 250000], [250000, 1000000]]) {
    let lo = from + 1, hi = to;
    if (moneyCalc({ ...p, price: lo }).short > 0) continue;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (moneyCalc({ ...p, price: mid }).short <= 0) lo = mid; else hi = mid; }
    if (moneyCalc({ ...p, price: to }).short <= 0) lo = to;
    best = Math.max(best, lo);
  }
  return Math.floor(best / 100) * 100;
}

// 누진세 계산: br = [[구간 끝, 세율], ...]
const progressive = (x, br) => { let t = 0, prev = 0; for (const [cap, r] of br) { if (x <= prev) break; t += (Math.min(x, cap) - prev) * r; prev = cap; } return t; };
const PROP_STD = [[6000, .001], [15000, .0015], [30000, .0025], [Infinity, .004]];
const PROP_ONE = [[6000, .0005], [15000, .001], [30000, .002], [Infinity, .0035]]; // 1주택 공시 9억 이하 특례
// 종합부동산세 세율(2주택 이하). 2027년은 2026-12-02 국회를 통과한 개정법 기준
const COMP = {
  2026: { fmv: 60, rates: [[30000, .005], [60000, .007], [120000, .01], [250000, .013], [500000, .015], [940000, .02], [Infinity, .027]] },
  2027: { fmv: 70, rates: [[30000, .005], [60000, .007], [120000, .013], [250000, .015], [500000, .02], [940000, .027], [Infinity, .035]] },
};
// 보유세(재산세·종부세) 어림 계산. 공시가격 = 시세 × ratio%. 나이·보유·거주 세액공제와 세부담 상한은 빼고 계산해요.
// homes = 이 집까지 합친 주택 수, live = 이 집에 직접 사는지(2027년부터 공제액이 달라져요). 다른 집의 세금은 넣지 않아요.
function holdTax(price, homes, ratio = 69, year = 2027, live = true) {
  const pub = price * ratio / 100, one = homes <= 1, Y = COMP[year];
  const fmv = one ? (pub <= 30000 ? 43 : pub <= 60000 ? 44 : 45) : 60;
  const base = pub * fmv / 100;
  const std = progressive(base, PROP_STD), prop = one && pub <= 90000 ? progressive(base, PROP_ONE) : std;
  const city = base * 0.0014, edu = prop * 0.2;
  // free = 여기까지는 종부세가 아예 없음, ded = 넘었을 때 빼 주는 금액
  let free, ded;
  if (year >= 2027) { free = one ? 140000 : 90000; ded = one ? (live ? 140000 : 120000) : (live ? 90000 : 40000); }
  else free = ded = one ? 120000 : 90000;
  const cBase = pub > free ? (pub - ded) * Y.fmv / 100 : 0;
  // 재산세와 겹치는 부분을 빼요: 재산세 × (종부세 과세표준 × 재산세 비율 × 0.4%) ÷ 표준세율로 계산한 재산세
  const dup = cBase > 0 ? prop * Math.min(1, cBase * fmv / 100 * 0.004 / std) : 0;
  const comp = Math.max(0, progressive(cBase, Y.rates) - dup), rural = comp * 0.2;
  return { year, pub, fmv, base, prop, city, edu, compFmv: Y.fmv, comp, rural, free, ded, total: prop + city + edu + comp + rural };
}

// 디딤돌 '방 공제': 수도권 아파트는 한도에서 최우선변제 소액보증금만큼 빼요 (신생아 특례, 연소득 4천만원·집값 3억 이하는 제외)
const ROOM_4800 = ["41111", "41113", "41115", "41117", "41131", "41133", "41135", "41150", "41171", "41173", "41190", "41192", "41194", "41196", "41210",
  "41281", "41285", "41287", "41290", "41310", "41360", "41390", "41410", "41430", "41450", "41461", "41463", "41465", "41570", "41590", "41591", "41593", "41595", "41597"];
const ROOM_2800 = ["41220", "41271", "41273", "41480", "41500", "41610", "28155"];
function roomDeduct(sgg) {
  const c = String(sgg);
  if (c.startsWith("11")) return 5500;
  if (c === "28710" || c === "28720") return 2500; // 강화·옹진
  if (ROOM_2800.includes(c)) return 2800;
  if (ROOM_4800.includes(c) || c.startsWith("28")) return 4800;
  return 2500;
}

if (typeof module !== "undefined") module.exports = { loanRules, loanCap, payment, loanFromPayment, acqTax, brokerFee, moneyCalc, maxPrice, holdTax, roomDeduct, homesAfter };
