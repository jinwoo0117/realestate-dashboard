# 집봄 — 수도권 아파트 시세·청약 대시보드

국토교통부 실거래가 API를 직접 호출해서 서울·경기·인천 아파트 매매 실거래를 매일 모으고,
GitHub Pages로 대시보드를 보여줘요. 파이썬 표준 라이브러리만 써서 추가 설치가 필요 없어요.

## 화면
- **청약**: 다가오는 30일 청약 일정, 수도권 아파트·무순위 공고(일정, 주택형별 분양가, 신축 시세 대비, 경쟁률·당첨 가점)
- **공공 전세·임대**: LH와 마이홈에 올라온 수도권 공공주택 공고(든든전세·전세임대·행복주택·공공분양 등), SH 미리내집·HUG 든든전세 모집 소식
- **홈**: 내 관심 목록 요약, 오늘 새로 올라온 거래·신고가·해제, 지역별 거래량, 실거래 목록
- **관심 목록**: 관심 지역과 단지를 직접 골라요 (이 브라우저에 저장). 어느 화면에서든 ☆로 추가 가능
- **최고점 대비 하락률**: 단지·면적별 보관 기간 최고가와 최근 3개월 중위가 비교
- **지역 시세**: 시군구별 중위 평당가·거래가·거래량 추이(최대 3곳 비교), 지역 × 면적 히트맵
- **단지 상세**: 단지 이름을 누르면 면적별 월별 시세 차트와 최근 거래

## 구조
- `scripts/regions.py` 수도권 시군구 코드 (2026년 화성·인천 개편 반영, 옛 코드도 과거 거래용으로 포함)
- `scripts/collect.py` 수집기. 월별 원자료를 `store/archive/YYYYMM.json.gz`에 쌓아요.
  매번 최근 3개월은 다시 받고, 최근 60개월 중 빠진 달은 최신 달부터 채우고, 더 오래된 달은 하루 4달씩 돌아가며 다시 받아 늦은 해제를 반영해요. 하루 호출 한도에 걸리면 다음 날 이어서 받아요.
- `scripts/apply.py` 청약홈 API로 수도권 분양 공고·주택형·경쟁률·당첨가점 수집 (`store/apply.json`)
- `scripts/public_housing.py` LH·마이홈 공공주택 공고와 SH·HUG 모집 소식 수집 (`store/public.json`). 공공데이터포털에서 [LH 분양임대공고문](https://www.data.go.kr/data/15058530/openapi.do)과 [마이홈 모집공고](https://www.data.go.kr/data/15108420/openapi.do) 활용신청이 필요해요. 키는 `DATA_GO_KR_KEY`를 같이 써요.
- `docs/eligibility.js` 공공주택 유형별 대표 신청 자격과 내 조건 비교 규칙. 해가 바뀌면 소득·자산 금액을 고쳐요.
- `docs/public-notes.json` 공고를 직접 읽고 정리한 자격 요약. API에 없는 SH·HUG 공고(`notices`)와 LH 공고별 자격(`elig`, 공고 id별)
- `scripts/make_map.py` 시군구 경계 지도(docs/map.json) 생성. 행정구역이 바뀔 때만 실행
- `scripts/build.py` 원자료로 화면용 집계 파일(`latest.json`, `regions.json`, `ranking.json`, `complexes.json`, `complex/*.json`)을 만들어요.
- `docs/` 대시보드 화면 (index.html, app.js, style.css). 대출·세금 계산은 `calc.js`, 용어 사전 내용은 `terms.js`
- `.github/workflows/collect.yml` 매일 오전 6시 30분(KST) 수집, 못 받았으면 오후 6시에 재시도 → 원자료는 `data` 브랜치에 저장 → Pages로 배포

- `scripts/guard.py` 원자료를 덮어쓰기 전에 파일이 사라지거나 크게 줄지 않았는지 확인해요. 이상하면 저장하지 않고 멈춰요.
- `scripts/retry.py` 못 받은 자료를 적어 두면, 오전 7시 23분·8시 47분과 오후 8시 17분(KST) 보충 실행이 새 컴퓨터에서 빠진 것만 다시 받아요. 빠진 게 없으면 바로 끝나요.
- `scripts/health.py` 보충 실행까지 실패하거나 실거래가 이틀 넘게 안 들어오면 GitHub 이슈로 알려요.
- `tests/` 계산과 수집 규칙 시험. `python3 -m unittest discover -s tests`와 `node --test tests/*.test.js`로 돌려요.

## 설정
1. Settings → Secrets and variables → Actions에 `DATA_GO_KR_KEY` (공공데이터포털 일반 인증키, Decoding)
2. Settings → Pages → Source: **GitHub Actions**
3. Actions → "실거래가 수집" → Run workflow (처음엔 60개월을 받느라 1~2시간 걸려요)

## 맥에서 직접 돌려 보기
```
export DATA_GO_KR_KEY='일반인증키(Decoding)'
python3 scripts/collect.py --store store --history 3
python3 scripts/build.py --store store --out docs/data
cd docs && python3 -m http.server 8000   # 브라우저에서 http://localhost:8000
```
(`docs/data`는 테스트용이라 올리지 않아요.)

## 숫자 읽는 법
- 거래가: 실제 계약 금액. 중위가·평당가: 그 달 거래를 모은 통계값 (평당가 = 거래가 ÷ 전용면적 평)
- 신고가·최고점: 가진 거래(2022년 1월 이후) 안에서 같은 단지·같은 전용면적(반올림 ㎡)끼리 비교
- 오늘 새로 올라온 거래: 어제 수집 때는 없었고 오늘 처음 보인 거래 (신고는 계약 후 최대 30일 늦게 올라와요)
