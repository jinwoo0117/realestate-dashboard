// 대출·세금 계산 시험: node --test tests/*.test.js   (금액 단위: 만원)
const test = require("node:test");
const assert = require("node:assert/strict");
const c = require("../docs/calc.js");
const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const base = { price: 90000, reg: true, hold: "none", income: 10000, debt: 0, cash: 50000, rate: 4.5, years: 30, stress: 3, dsr: 40, big: false, etc: 300 };

test("수도권 주담대 최대 금액은 집값에 따라 6억·4억·2억 (비규제지역도 같음)", () => {
  for (const reg of [true, false]) {
    assert.equal(c.loanRules(150000, reg, "first", 9000).cap, 60000);
    assert.equal(c.loanRules(150001, reg, "first", 9000).cap, 40000);
    assert.equal(c.loanRules(250001, reg, "first", 9000).cap, 20000);
  }
});
test("LTV: 규제 40, 서민 60, 생애최초·비규제 70, 집을 안 팔고 더 사면 0", () => {
  assert.equal(c.loanRules(90000, true, "none", 10000).ltv, 40);
  assert.equal(c.loanRules(80000, true, "none", 9000).ltv, 60);
  assert.equal(c.loanRules(90000, true, "first", 10000).ltv, 70);
  assert.equal(c.loanRules(90000, false, "none", 10000).ltv, 70);
  assert.equal(c.loanRules(90000, false, "keep", 10000).ltv, 0);
  assert.equal(c.loanRules(90000, true, "multi", 10000).ltv, 0);
});
test("월 상환액과 거꾸로 계산이 맞물림", () => {
  near(c.payment(30000, 4.5, 30), 152, 0.1);
  near(c.loanFromPayment(c.payment(30000, 4.5, 30), 4.5, 30), 30000, 0.01);
});
test("취득세: 1주택 1~3%, 다주택 중과 8%·12%", () => {
  assert.equal(c.acqTax(60000, false, false).rate, 1);
  assert.equal(c.acqTax(75000, false, false).rate, 2);
  assert.equal(c.acqTax(100000, false, false).rate, 3);
  near(c.acqTax(100000, true, false).total, 3000 + 300 + 200);
  assert.equal(c.acqTax(50000, false, true).relief, 200);
  assert.equal(c.acqTax(100000, false, false, 2, false).rate, 3);
  near(c.acqTax(100000, false, false, 2, true).total, 8000 + 400);
  assert.equal(c.acqTax(100000, false, false, 3, false).rate, 8);
  near(c.acqTax(100000, true, false, 3, true).total, 12000 + 400 + 1000);
});
test("중개보수 상한", () => {
  assert.equal(c.brokerFee(80000), 320);
  assert.equal(c.brokerFee(100000), 500);
  assert.equal(c.brokerFee(200000), 1400);
});
test("한도는 LTV·최대 금액·DSR 중 가장 작은 값, 은행 자체 한도도 반영", () => {
  const r = c.moneyCalc(base);
  assert.equal(r.loan, 36000);
  assert.equal(r.bind, "ltv");
  const k = c.moneyCalc({ ...base, bankCap: 30000 });
  assert.equal(k.loan, 30000);
  assert.equal(k.bind, "cap");
  assert.equal(c.moneyCalc({ ...base, income: 3000, debt: 1200 }).loan, 0);
});
test("살 수 있는 최대 집값은 실제로 살 수 있고, 한도가 끊기는 곳 너머도 찾음", () => {
  for (const cash of [10000, 30000, 100000, 150000, 240000]) {
    const p = { ...base, income: 30000, cash, reg: false }, m = c.maxPrice(p);
    assert.ok(c.moneyCalc({ ...p, price: m }).short <= 0, `${cash}`);
    for (let x = m + 500; x < m + 60000; x += 500) assert.ok(c.moneyCalc({ ...p, price: x }).short > 0, `${cash}: ${x}도 살 수 있음`);
  }
});
test("종부세: 2027년 1주택은 공시 14억까지 없음, 넘으면 거주 14억·비거주 12억 공제", () => {
  const at = (pub, homes, year, live) => c.holdTax(pub, homes, 100, year, live);
  assert.equal(at(140000, 1, 2027, true).comp, 0);
  assert.equal(at(140000, 1, 2027, false).comp, 0);
  assert.ok(at(140000, 1, 2026, true).comp > 0);
  // 공시 20억, 거주: (20-14)억 × 70% = 4.2억 → 150 + 84 = 234만, 겹치는 재산세 42000 × 45% × 0.4% = 75.6만
  near(at(200000, 1, 2027, true).comp, 234 - 75.6, 0.1);
  // 비거주: (20-12)억 × 70% = 5.6억 → 150 + 182 = 332만, 겹침 100.8만
  near(at(200000, 1, 2027, false).comp, 332 - 100.8, 0.1);
  // 2026년: (20-12)억 × 60% = 4.8억 → 150 + 126 = 276만, 겹침 86.4만
  near(at(200000, 1, 2026, true).comp, 276 - 86.4, 0.1);
});
test("종부세: 2주택은 9억까지 없음, 2027년 비거주는 4억만 공제", () => {
  assert.equal(c.holdTax(90000, 2, 100, 2027, false).comp, 0);
  assert.equal(c.holdTax(120000, 2, 100, 2027, true).ded, 90000);
  assert.equal(c.holdTax(120000, 2, 100, 2027, false).ded, 40000);
});
test("재산세: 1주택 공시 6억 특례세율", () => {
  // 6억 × 44% = 2.64억 → 3 + 9 + 22.8
  near(c.holdTax(60000, 1, 100).prop, 34.8, 0.01);
});
test("디딤돌 방 공제 지역 구분", () => {
  assert.equal(c.roomDeduct("11440"), 5500);
  assert.equal(c.roomDeduct("41465"), 4800);
  assert.equal(c.roomDeduct("41220"), 2800);
  assert.equal(c.roomDeduct("41670"), 2500);
  assert.equal(c.roomDeduct("28710"), 2500);
});
