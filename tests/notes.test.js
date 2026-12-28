// 매일 고치는 공고 정리 파일(docs/public-notes.json)이 화면에서 읽을 수 있는 모양인지 확인해요
const test = require("node:test"), assert = require("node:assert");
const notes = require("../docs/public-notes.json");
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const lines = (a) => Array.isArray(a) && a.length > 0 && a.every(x => typeof x === "string" && x.trim());

test("더한 공고에 필요한 항목이 모두 있다", () => {
  assert.match(notes.updatedAt, DAY);
  assert.equal(new Set(notes.notices.map(n => n.id)).size, notes.notices.length);
  for (const n of notes.notices) {
    for (const k of ["id", "org", "name", "region", "program", "from"]) assert.ok(n[k], `${n.id} ${k}`);
    assert.ok(["jeonse", "rent", "sale"].includes(n.group), n.id);
    assert.match(n.url, /^https:\/\//);
    for (const k of ["notice", "begin", "end", "winner"]) assert.ok(n[k] == null || DAY.test(n[k]), `${n.id} ${k}`);
    assert.equal(typeof n.original, "boolean");
    assert.ok(lines(n.elig), n.id);
  }
});

test("공고별 자격 요약에 출처와 원문 확인 여부가 있다", () => {
  for (const [id, e] of Object.entries(notes.elig)) {
    assert.match(id, /^(lh|mh)-/);
    assert.ok(e.from, id);
    assert.ok(e.url == null || e.url.startsWith("https://"), id);
    assert.equal(typeof e.original, "boolean", id);
    assert.ok(lines(e.items), id);
    assert.ok(e.ask == null || lines(e.ask), id);  // 내 조건과 견줄 때 꼭 확인할 것 (없어도 돼요)
  }
});
