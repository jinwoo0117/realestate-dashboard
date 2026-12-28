"use strict";
// ------------------------------------------------------------------ 공공주택 신청 자격 (유형별 대표 기준)
// 해가 바뀌면 ELIG_AS_OF, INCOME_100, 총자산·자동차 금액을 새 공고에 맞춰 고치고 `node --test tests/*.test.js`로 확인하세요.
// 금액 단위는 모두 만원, 소득은 세전 월소득이에요.
const ELIG_AS_OF = "2026-12-28";
// 2026년 공고에 쓰는 전년도 도시근로자 가구원수별 월평균소득 100% (1인~6인)
const INCOME_100 = [381.3363, 586.627, 816.8429, 880.2202, 932.6985, 990.6263];
const CAR_MAX = 4542;
const incomeLimit = (pct, size, add) => INCOME_100[Math.min(Math.max(size, 1), 6) - 1] * (pct + (add ? (size === 1 ? 20 : size === 2 ? 10 : 0) : 0)) / 100;

const SRC = {
  sh2: ["SH 미리내집 청약자격", "https://www.i-sh.co.kr/app/lay2/S48T6792C6812/contents.do"],
  sh1: ["SH 장기전세 청약자격", "https://www.i-sh.co.kr/app/lay2/S48T1587C589/contents.do"],
  hug: ["HUG 든든전세 공고문(9월)", "https://www.khug.or.kr/hug/homepage_file_upload/jeonse_notice_260930.pdf"],
  lh: (mid) => ["LH 입주자격 안내", `https://www.lh.or.kr/menu.es?mid=${mid}`],
};
// need: 꼭 맞아야 하는 상황. income: [외벌이 %, 맞벌이 %], add: 1인 +20%p·2인 +10%p ("maybe"면 공고마다 달라 확인 필요)
// asset: [기본, 어린 자녀 1명, 2명 이상]
const ELIG = [
  { id: "hug", name: "HUG 든든전세", group: "jeonse", who: "무주택세대구성원이면 누구나 (나이·혼인 상관없음)", money: "소득·자산 기준 없음", stay: "최장 8년, 시세 90% 이하 전세", src: SRC.hug },
  { id: "lhdd", name: "LH 든든전세", group: "jeonse", who: "무주택이고 모집 지역에 주민등록이 있는 사람", money: "소득·자산 기준 없음", stay: "최장 8년, 시세 80~90% 전세", ask: "모집 지역에 주민등록이 있어야 해요", src: SRC.lh("a10401040400") },
  { id: "ddjt", name: "전세임대형 든든주택", group: "jeonse", need: "family", who: "신생아·다자녀 가구(1순위), 신혼·예비신혼부부(2순위)", money: "소득·자산 기준 없음", stay: "최장 8년, 수도권 전세금 2억까지 지원", src: ["경향신문 (LH 2026년 4월 모집)", "https://www.khan.co.kr/article/202604211107001"] },
  { id: "mirinae", name: "미리내집 (장기전세주택2)", group: "jeonse", need: "newlywed", seoul: true, clean5: true, income: [120, 180], incomeBig: [150, 200], asset: [66200, 72800, 79400], car: true,
    who: "서울에 사는 무주택 신혼부부(혼인 7년 이내)·예비신혼부부. 부부 모두 최근 5년간 집이 없었어야 해요", money: "소득 60㎡ 이하 120%(맞벌이 180%), 60㎡ 초과 150%(맞벌이 200%) · 총자산 6억 6,200만 · 차 4,542만 이하", stay: "10년, 아이를 낳으면 최장 20년", src: SRC.sh2 },
  { id: "mirinae2", name: "일반주택형 미리내집", group: "jeonse", need: "married", income: [130, 200], add: "maybe", asset: [36200], who: "무주택 신혼·예비신혼부부, 혼인 가구, 신생아 가구, 한부모가족", money: "소득 130%(맞벌이 200%) · 총자산 3억 6,200만 이하", stay: "10년, 자녀가 있으면 14년", src: ["SH 2026년 2차 모집 기사", "https://www.businessplus.kr/news/articleView.html?idxno=122061"] },
  { id: "long", name: "장기전세", group: "jeonse", need: "adult", seoul: true, income: [105, 140], incomeBig: [150, 200], asset: [66200, 72800, 79400], car: true, who: "서울에 사는 성년 무주택세대구성원. 청약통장 납입 횟수가 순위에 들어가요", money: "소득 작은 집 105%(맞벌이 140%), 큰 집 150%(맞벌이 200%) · 총자산 6억 6,200만 · 차 4,542만 이하", stay: "최장 20년, 시세 80% 이하 전세", src: SRC.sh1 },
  { id: "nb2", name: "신혼·신생아 매입임대Ⅱ (전세형)", group: "jeonse", need: "married", income: [130, 200], add: true, asset: [36200, 39600, 43100], who: "무주택 신혼·예비신혼부부, 신생아 가구, 혼인 가구, 어린 자녀가 있는 한부모가족", money: "소득 130%(맞벌이 200%) · 총자산 3억 6,200만 이하(자녀가 있으면 더 높음)", stay: "10년, 자녀가 있으면 14년", src: ["LH 2026년 2차 모집공고 정리", "https://jugeo.co.kr/announcements/413544d3-05d9-4f6f-9b23-5237d404f5e6"] },
  { id: "njt2", name: "신혼·신생아 전세임대Ⅱ", group: "jeonse", need: "newfam", income: [130, 200], add: "maybe", asset: [36200], who: "무주택 신혼·예비신혼부부, 6세 이하 자녀가 있는 가구, 신생아 가구", money: "소득 130%(맞벌이 200%) · 자산은 6년 분양전환임대 기준", stay: "10년, 자녀가 있으면 14년. 수도권 전세금 2억 4,000만까지 지원", src: SRC.lh("a10401020700") },
  { id: "yjt", name: "청년 전세임대", group: "jeonse", need: "youth", income: [100, 100], solo: true, asset: [25100], who: "무주택 만 19~39세, 대학생, 취업준비생", money: "3순위 기준: 본인 소득 1인 가구 100% · 총자산 2억 5,100만 이하", stay: "기본 10년. 수도권 혼자 살면 전세금 1억 2,000만까지 지원", src: SRC.lh("a10401020400") },
  { id: "ybuy", name: "청년 매입임대", group: "rent", need: "youthSingle", income: [100, 100], solo: true, asset: [25100], who: "무주택 미혼 만 19~39세, 대학생, 취업준비생", money: "3순위 기준: 본인 소득 1인 가구 100% · 총자산 2억 5,100만 이하", stay: "최장 10년", src: SRC.lh("a10401020200") },
  { id: "happyY", name: "행복주택 (청년)", group: "rent", need: "youth", income: [100, 100], add: true, asset: [25100], car: true, who: "무주택 만 19~39세", money: "소득 100%(1인 120%, 2인 110%) · 총자산 2억 5,100만 · 차 4,542만 이하", stay: "최장 10년", src: SRC.lh("a10401020100") },
  { id: "happyN", name: "행복주택 (신혼부부)", group: "rent", need: "newfam", income: [100, 120], add: true, asset: [34500], car: true, who: "무주택 신혼·예비신혼부부, 6세 이하 자녀가 있는 가구", money: "소득 100%(맞벌이 120%, 2인 +10%p) · 총자산 3억 4,500만 · 차 4,542만 이하", stay: "10년, 자녀가 있으면 14년", src: SRC.lh("a10401020100") },
  { id: "happyO", name: "행복주택 (고령자)", group: "rent", need: "senior", income: [100, 100], add: true, asset: [34500], car: true, who: "무주택 만 65세 이상", money: "소득 100%(1인 120%, 2인 110%) · 총자산 3억 4,500만 · 차 4,542만 이하", stay: "20년", src: SRC.lh("a10401020100") },
  { id: "kookmin", name: "국민임대", group: "rent", need: "adult", income: [70, 70], add: true, asset: [34500], car: true, who: "무주택세대구성원", money: "소득 70%(1인 90%, 2인 80%) · 총자산 3억 4,500만 · 차 4,542만 이하", stay: "최대 30년, 시세 60~80%", src: SRC.lh("a10401040100") },
];
// 공고 이름으로만 고르는 유형. 유형 목록에는 넣지 않고, 공고와 내 조건을 견줄 때만 써요.
const ELIG_EXTRA = [
  { re: /전세임대\s*(Ⅰ|I)(?![ⅠI])/, name: "신혼·신생아 전세임대Ⅰ", need: "newfam", income: [70, 90], add: "maybe", asset: [34500], car: true, who: "무주택 신혼·예비신혼부부, 6세 이하 자녀가 있는 가구, 신생아 가구", money: "소득 70%(맞벌이 90%) · 총자산 3억 4,500만 · 차 4,542만 이하" },
  { re: /청년 전세임대 1순위/, name: "청년 전세임대 1순위", need: "youth", ask: "수급자·차상위계층·한부모가족 가구의 청년만 신청할 수 있어요", who: "무주택 청년 중 생계·주거·의료급여 수급자, 차상위계층, 한부모가족 가구", money: "1순위는 위 자격으로 정해요" },
  { re: /다자녀 전세임대/, name: "다자녀 전세임대", need: "kids2", income: [70, 70], add: "maybe", asset: [34500], car: true, who: "미성년 자녀(태아 포함)를 2명 이상 키우는 무주택 가구", money: "소득 70% 이하 · 자산은 국민임대 기준(총자산 3억 4,500만 · 차 4,542만). 2년 안에 태어난 자녀가 있는 수급자·차상위·한부모가족이 1순위" },
  { re: /영구임대/, name: "영구임대", need: "adult", asset: [24500, 27000, 29400], car: true, ask: "수급자·국가유공자·장애인 등이 먼저예요. 일반은 소득 50%(1인 70%, 2인 60%) 이하여야 해요", who: "생계·의료급여 수급자, 국가유공자, 한부모가족, 장애인 등이 먼저이고, 일반 저소득 무주택 가구가 뒤 순위", money: "일반: 소득 50%(1인 70%, 2인 60%) · 총자산 2억 4,500만 · 차 4,542만 이하" },
  { re: /(잔여|미분양).*(순번|선착순|동호지정)/, name: "남은 집 선착순 분양", need: "adult", ownerOk: true, ask: "남은 집을 순서대로 파는 공고예요. 집이 있어도 되는지 공고문에서 확인하세요", who: "남은 집을 순서대로 골라 계약해요", money: "소득·자산 기준은 공고문에서 확인하세요" },
  { re: /^(?!.*(잔여|무순위|추첨|임대)).*공공분양주택/, name: "공공분양", need: "adult", ask: "청약통장 납입 횟수, 사는 지역, 면적별 소득 기준을 공고문에서 확인하세요", who: "수도권에 사는 무주택세대구성원. 일반공급 1순위는 청약통장 가입 1년, 납입 12회 이상", money: "전용 60㎡ 이하 일반공급: 소득 100%(맞벌이 140%) · 부동산 2억 1,550만 · 차 4,542만 이하. 특별공급은 유형마다 달라요" },
  { re: /매입임대(주택)?\s*(Ⅰ|I)(?![ⅠI])/, name: "신혼·신생아 매입임대Ⅰ", need: "newfam", income: [70, 90], add: "maybe", asset: [34500], car: true, who: "무주택 신혼·예비신혼부부, 신생아 가구, 어린 자녀가 있는 가구", money: "소득 70%(맞벌이 90%) · 총자산 3억 4,500만 · 차 4,542만 이하" },
];
// 대상이 따로 정해졌거나 자격을 풀어 준 공고: 대표 기준과 견주면 틀릴 수 있어요
const SPECIAL_NOTICE = /완화|철거민|기관공급|창업지원|일자리연계|장애인/;
// 공고 → 견줄 기준 목록. 기준을 정할 수 없으면 null
function noticeKinds(n) {
  if (SPECIAL_NOTICE.test(n.name)) return null;
  const x = ELIG_EXTRA.find(k => k.re.test(n.name));
  if (x) return [x];
  const ids = { "미리내집": [/일반주택/.test(n.name) ? "mirinae2" : "mirinae"], "장기전세": n.org === "SH" ? ["long"] : [], "든든전세": [n.org === "HUG" ? "hug" : "lhdd"], "국민임대": ["kookmin"],
    "행복주택": /신혼희망타운/.test(n.name) ? ["happyN"] : ["happyY", "happyN", "happyO"],
    "전세임대": /든든/.test(n.name) ? ["ddjt"] : /신혼/.test(n.name) ? ["njt2"] : /청년/.test(n.name) ? ["yjt"] : [],
    "매입임대": /신혼.*(Ⅱ|전세형)/.test(n.name) ? ["nb2"] : /청년/.test(n.name) && !/기숙사/.test(n.name) ? ["ybuy"] : [] }[n.program] || [];
  return ids.length ? ELIG.filter(p => ids.includes(p.id)) : null;
}
const NEEDS = {
  kids2: [(m) => m.kids >= 2, "미성년 자녀가 2명 이상이어야 해요"],
  adult: [(m) => m.age >= 19, "성년(만 19세 이상)만 신청할 수 있어요"],
  newlywed: [(m) => m.marry === "engaged" || m.marry === "new", "혼인 7년 이내이거나 결혼 예정이어야 해요"],
  married: [(m) => m.marry !== "single" || m.kid6 > 0 || m.baby, "신혼·혼인 가구나 어린 자녀가 있는 가구가 대상이에요"],
  newfam: [(m) => m.marry === "engaged" || m.marry === "new" || m.kid6 > 0 || m.baby, "혼인 7년 이내이거나 6세 이하 자녀가 있어야 해요"],
  family: [(m) => m.marry === "engaged" || m.marry === "new" || m.baby || m.kids >= 2, "신혼부부, 신생아 가구, 다자녀 가구가 대상이에요"],
  youth: [(m) => m.age >= 19 && m.age <= 39, "만 19~39세가 대상이에요"],
  youthSingle: [(m) => m.age >= 19 && m.age <= 39 && m.marry === "single", "미혼인 만 19~39세가 대상이에요"],
  senior: [(m) => m.age >= 65, "만 65세 이상이 대상이에요"],
};
// 내 조건 → { v: "ok"(기준 안) | "ask"(확인 필요) | "no"(기준 밖), why: [이유] }
function checkElig(p, m) {
  const no = [], ask = [];
  if (m.owner && !p.ownerOk) no.push("집이 있으면 신청할 수 없어요");
  if (p.need && !NEEDS[p.need][0](m)) no.push(NEEDS[p.need][1]);
  if (p.seoul && !m.seoul) no.push("공고일에 서울에 살고 있어야 해요");
  if (p.clean5 && m.owned5) no.push("부부 모두 최근 5년 안에 집을 가진 적이 없어야 해요");
  if (p.ask) ask.push(p.ask);
  if (p.income && m.income != null) {
    const i = m.dual ? 1 : 0, size = p.solo ? 1 : m.size;
    if (m.income > incomeLimit(p.income[i], size, p.add === true)) {
      if (p.solo && m.size > 1) ask.push(`본인 소득만 봐요. 본인 월소득이 약 ${Math.floor(incomeLimit(p.income[i], 1, false)).toLocaleString()}만원 이하인지 확인하세요`);
      else if (p.incomeBig && m.income <= incomeLimit(p.incomeBig[i], size, false)) ask.push("소득이 작은 집 기준은 넘고, 큰 집 기준에는 들어요");
      else if (p.add === "maybe" && m.income <= incomeLimit(p.income[i], size, true)) ask.push("소득이 기준 근처예요. 1~2인 가구는 더 높게 봐 주는지 공고에서 확인하세요");
      else no.push(`월소득이 기준(약 ${Math.floor(incomeLimit((p.incomeBig || p.income)[i], size, p.add === true)).toLocaleString()}만원)을 넘어요`);
    }
  }
  if (p.asset && m.asset != null) {
    const cap = p.asset[Math.min(m.kid2023 || 0, p.asset.length - 1)];
    if (m.asset > cap) no.push(`총자산이 기준(${cap.toLocaleString()}만원)을 넘어요`);
  }
  if (p.car && m.car != null && m.car > CAR_MAX) (m.kid2023 && p.asset.length > 1 ? ask : no).push(`차값이 기준(${CAR_MAX.toLocaleString()}만원)을 넘어요`);
  if (p.income && (m.income == null || m.asset == null) && !no.length) ask.push("소득과 자산을 넣으면 더 정확해요");
  return no.length ? { v: "no", why: no } : ask.length ? { v: "ask", why: ask } : { v: "ok", why: [] };
}
// 공고 하나를 내 조건과 견줘요. 대상이 여럿이면(청년·신혼·고령자) 가장 잘 맞는 것으로 봐요.
// n.ask: 이 공고에서만 꼭 확인할 것(public-notes.json에 적어요)
function checkNotice(n, m) {
  const kinds = noticeKinds(n), extra = n.ask || [];
  if (!kinds) return { v: "ask", why: ["대상이 따로 정해진 공고라 직접 견주지 못했어요. 공고문을 확인하세요", ...extra] };
  const order = ["ok", "ask", "no"];
  const best = kinds.map(p => ({ p, ...checkElig(p, m) })).sort((a, b) => order.indexOf(a.v) - order.indexOf(b.v))[0];
  if (best.v === "no") return { v: "no", why: kinds.length > 1 && !m.owner ? ["뽑는 대상 가운데 맞는 것이 없어요", ...best.why] : best.why };
  return { v: best.v === "ok" && !extra.length ? "ok" : "ask", why: [...(kinds.length > 1 ? [`${best.p.name} 기준으로 봤어요`] : []), ...best.why, ...extra] };
}
if (typeof module !== "undefined") module.exports = { ELIG, checkElig, incomeLimit, noticeKinds, checkNotice };
