# 수도권 아파트 실거래 대시보드 (1단계)

국토교통부 실거래가 API를 직접 호출해서 서울·경기·인천 아파트 매매 실거래를 매일 모으고,
GitHub Pages로 대시보드를 보여줘요. 추가 설치가 필요 없는 파이썬 표준 라이브러리만 써요.

## 폴더 구성
- `scripts/regions.py` 수도권 시군구 코드 (2026년 화성·인천 개편 반영, 옛 코드도 과거 거래용으로 포함)
- `scripts/collect.py` 수집기. `docs/data/latest.json`, `docs/data/max_prices.json`을 만들어요.
- `docs/index.html` 대시보드 화면
- `.github/workflows/collect.yml` 매일 오전 6시 30분(KST) 자동 수집

## 처음 설정
1. 이 폴더를 GitHub 저장소로 올려요.
2. 저장소 Settings → Secrets and variables → Actions → New repository secret
   - 이름: `DATA_GO_KR_KEY`
   - 값: 공공데이터포털 마이페이지의 **일반 인증키(Decoding)**
3. Settings → Pages → Source: Deploy from a branch → `main` / `/docs`
4. Actions 탭 → "실거래가 수집" → Run workflow → backfill 칸에 `24` 입력 후 실행
   (최근 24개월로 단지별 최고가 표를 채워요. 1시간 남짓 걸려요.)
5. 그다음부터는 매일 자동으로 돌아요.

## 맥에서 직접 돌려 보기
```
export DATA_GO_KR_KEY='일반인증키(Decoding)'
python3 scripts/collect.py --months 1
cd docs && python3 -m http.server 8000   # 브라우저에서 http://localhost:8000
```

## 숫자 읽는 법
- 거래가: 실제 계약 금액
- 신고가: 모은 기간 안에서 같은 단지·같은 전용면적(반올림 ㎡)의 최고가를 넘은 거래
- 오늘 새로 올라온 거래: 어제 수집 때는 없었고 오늘 처음 보인 거래 (신고는 계약 후 최대 30일 늦게 올라와요)
