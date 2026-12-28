// 공공 공고의 접수 상태와 날짜 표시 (docs/app.js에서 해당 함수만 꺼내 확인해요)
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const src = fs.readFileSync(path.join(__dirname, "../docs/app.js"), "utf8");
const part = src.slice(src.indexOf("const publicSpans"), src.indexOf("\n}", src.indexOf("function publicStatus")) + 2);
const day = src.match(/const fmtDate = .*/)[0];
const { publicStatus, publicNext, publicDay } = new Function(`${day}\n${part}\nreturn { publicStatus, publicNext, publicDay };`)();

test("앞 접수가 끝나고 다음 접수를 기다리면 접수 예정이다", () => {
  const n = { begin: "2026-12-21", end: "2027-01-05", detail: { times: [["사전청약당첨자", "2026.12.21 10:00 ~ 2026.12.22 17:00"], ["신혼부부특별", "2027.01.04 10:00 ~ 2027.01.04 17:00"]] } };
  assert.equal(publicStatus(n, "2026-12-22"), "open");
  assert.equal(publicStatus(n, "2026-12-28"), "soon");
  assert.equal(publicNext(n, "2026-12-28"), "2027-01-04");
  assert.equal(publicStatus(n, "2027-01-04"), "open");
  assert.equal(publicStatus(n, "2027-01-06"), "past");
});

test("상세 일시가 없으면 접수 시작일과 마감일로 정한다", () => {
  assert.equal(publicStatus({ begin: "2027-01-04", end: "2027-01-06" }, "2026-12-28"), "soon");
  assert.equal(publicStatus({ begin: "2026-12-01", end: "2027-01-06" }, "2026-12-28"), "open");
});

test("1년쯤 떨어진 날짜는 연도를 붙인다", () => {
  assert.equal(publicDay("2028-07-02", "2026-12-28"), "2028.7.2");
  assert.equal(publicDay("2027-01-05", "2026-12-28"), "1.5");
});
