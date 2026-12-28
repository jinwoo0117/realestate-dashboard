// 공공주택 자격 확인 시험: node --test tests/*.test.js   (금액 단위: 만원, 월소득)
const test = require("node:test");
const assert = require("node:assert/strict");
const { ELIG, checkElig, incomeLimit, noticeKinds, checkNotice } = require("../docs/eligibility.js");
const me = { age: 32, marry: "new", size: 2, income: 700, dual: false, asset: 20000, car: 0, kids: 0, kid6: 0, kid2023: 0, baby: false, seoul: true, owner: false, owned5: false };
const v = (id, o = {}) => checkElig(ELIG.find(p => p.id === id), { ...me, ...o }).v;

test("소득 기준 금액이 공고에 적힌 값과 같다", () => {
  assert.equal(incomeLimit(120, 2, false).toFixed(1), "704.0");  // SH 미리내집 2인 120% = 7,039,524원
  assert.equal(incomeLimit(130, 2, true).toFixed(1), "821.3");   // LH 매입임대Ⅱ 2인 = 8,212,778원
  assert.equal(incomeLimit(70, 1, true).toFixed(1), "343.2");    // 국민임대 1인 = 3,432,027원
});
test("미리내집: 신혼·서울·5년 무주택, 맞벌이와 면적에 따라 소득 기준이 다르다", () => {
  assert.equal(v("mirinae"), "ok");
  assert.equal(v("mirinae", { income: 800 }), "ask");  // 60㎡ 초과만 가능
  assert.equal(v("mirinae", { income: 900 }), "no");
  assert.equal(v("mirinae", { income: 1000, dual: true }), "ok");
  assert.equal(v("mirinae", { seoul: false }), "no");
  assert.equal(v("mirinae", { owned5: true }), "no");
  assert.equal(v("mirinae", { marry: "old" }), "no");
  assert.equal(v("mirinae", { asset: 70000 }), "no");
  assert.equal(v("mirinae", { asset: 70000, kid2023: 1 }), "ok");
});
test("HUG 든든전세는 소득·자산을 보지 않고 무주택만 본다", () => {
  assert.equal(v("hug", { income: 5000, asset: 200000, marry: "single" }), "ok");
  assert.equal(v("hug", { owner: true }), "no");
});
test("나이·미혼 조건과 빈 칸 처리", () => {
  assert.equal(v("ybuy", { marry: "single", size: 1, income: 300 }), "ok");
  assert.equal(v("ybuy", { age: 40, marry: "single" }), "no");
  assert.equal(v("kookmin", { income: null, asset: null }), "ask");
});

const nv = (name, program, o = {}, n = {}) => checkNotice({ name, program, org: "LH", ...n }, { ...me, ...o }).v;
test("공고를 유형에 맞는 기준과 견준다", () => {
  assert.equal(noticeKinds({ name: "2026년 제2차 일반주택형 미리내집 모집", program: "미리내집", org: "SH" })[0].id, "mirinae2");
  assert.deepEqual(noticeKinds({ name: "과천주암 C2블록 신혼희망타운 행복주택", program: "행복주택" }).map(p => p.id), ["happyN"]);
  assert.equal(nv("신혼희망타운 행복주택", "행복주택", { income: 500 }), "ok");
  assert.equal(nv("신혼희망타운 행복주택", "행복주택", { income: 500, marry: "old" }), "no");
  assert.equal(nv("서울공릉 행복주택", "행복주택", { income: 380, marry: "single", size: 1 }), "ok");  // 청년으로 맞아요
  assert.equal(nv("서울공릉 행복주택", "행복주택", { marry: "old", age: 50, income: 300 }), "no");
});
test("전세임대 Ⅰ과 Ⅱ, 다자녀를 구분한다", () => {
  assert.equal(nv("2026년 신혼·신생아 전세임대 I 입주자 수시모집 공고", "전세임대", { income: 700 }), "no");
  assert.equal(nv("2026년 신혼·신생아 전세임대Ⅱ 입주자 수시모집 공고", "전세임대", { income: 700 }), "ok");
  assert.equal(nv("2026 다자녀 전세임대 입주자 수시모집 공고", "전세임대", { income: 300 }), "no");
  assert.equal(nv("2026 다자녀 전세임대 입주자 수시모집 공고", "전세임대", { income: 300, kids: 2, size: 4 }), "ok");
});
test("견줄 수 없거나 꼭 확인할 것이 있으면 '확인 필요'다", () => {
  assert.equal(nv("광명소하 행복주택(일자리연계형 지원주택)", "행복주택", { owner: true }), "ask");
  assert.equal(nv("수원당수 B-3블록 공공분양주택 입주자모집공고", "공공분양"), "ask");
  assert.equal(nv("수원당수 B-3블록 공공분양주택 입주자모집공고", "공공분양", { owner: true }), "no");
  assert.equal(nv("인천영종 공공분양 잔여세대 입주자모집공고(순번추첨 동호지정)", "공공분양", { owner: true }), "ask");
  assert.equal(nv("신혼희망타운 행복주택", "행복주택", { income: 500 }, { ask: ["서울에 살아야 해요"] }), "ask");
});
