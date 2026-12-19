"""수도권 아파트 매매 실거래가 수집기.

국토교통부_아파트 매매 실거래가 상세 자료 API를 직접 호출해서
docs/data/latest.json (대시보드용)과 docs/data/max_prices.json (신고가 판단용)을 만든다.

사용법:
    export DATA_GO_KR_KEY=발급받은_일반인증키(Decoding)
    python scripts/collect.py               # 이번 달 + 지난 2달 수집 (매일 실행용)
    python scripts/collect.py --backfill 24 # 처음 한 번: 최근 24개월로 단지별 최고가 표 만들기
    python scripts/collect.py --backfill 36 --skip 24  # 이어받기: 25~60개월 전
    python scripts/collect.py --mock FILE   # API 없이 XML 파일로 테스트
"""

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from regions import LEGACY, all_regions, sido_of  # noqa: E402

API_URL = "https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev"
KST = timezone(timedelta(hours=9))
ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "docs" / "data"
LATEST = DATA_DIR / "latest.json"
MAX_PRICES = DATA_DIR / "max_prices.json"
ROWS = 1000


# ---------------------------------------------------------------- API 호출

def fetch_xml(code, ym, page, key):
    # 인증키는 Decoding 키를 받아 여기서 한 번만 인코딩한다 (이중 인코딩 방지).
    params = urllib.parse.urlencode({
        "serviceKey": key, "LAWD_CD": code, "DEAL_YMD": ym,
        "pageNo": page, "numOfRows": ROWS,
    })
    url = f"{API_URL}?{params}"
    last_err = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=30) as resp:
                return resp.read()
        except (urllib.error.URLError, TimeoutError) as e:
            last_err = e
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"{code} {ym} p{page}: 연결 실패 ({last_err})")


def parse_items(xml_bytes, where):
    root = ET.fromstring(xml_bytes)
    code = (root.findtext(".//resultCode") or root.findtext(".//returnReasonCode") or "").strip()
    if code not in ("000", "00", ""):
        msg = root.findtext(".//resultMsg") or root.findtext(".//returnAuthMsg") or ""
        raise RuntimeError(f"{where}: API 오류 {code} {msg.strip()}")
    total = int(root.findtext(".//totalCount") or 0)
    items = [{c.tag: (c.text or "").strip() for c in item} for item in root.iter("item")]
    return items, total


def fetch_month(code, ym, key):
    items, page = [], 1
    while True:
        batch, total = parse_items(fetch_xml(code, ym, page, key), f"{code} {ym}")
        items += batch
        if len(items) >= total or not batch:
            return items
        page += 1
        time.sleep(0.1)


# ---------------------------------------------------------------- 정리

def to_int(s):
    try:
        return int(str(s).replace(",", "").strip())
    except ValueError:
        return None


def to_float(s):
    try:
        return float(str(s).strip())
    except ValueError:
        return None


def normalize(raw, queried_code, regions):
    price = to_int(raw.get("dealAmount"))
    area = to_float(raw.get("excluUseAr"))
    y, m, d = (to_int(raw.get(k)) for k in ("dealYear", "dealMonth", "dealDay"))
    if not (price and area and y and m and d):
        return None
    sgg = raw.get("sggCd") or queried_code
    if sgg not in regions or sgg in LEGACY:
        sgg_name = regions.get(sgg) or regions.get(queried_code, sgg)
    else:
        sgg_name = regions[sgg]
    rec = {
        "sgg": sgg,
        "sido": sido_of(sgg),
        "region": sgg_name,
        "dong": raw.get("umdNm", ""),
        "jibun": raw.get("jibun", ""),
        "apt": raw.get("aptNm", ""),
        "aptDong": raw.get("aptDong", ""),
        "area": round(area, 2),
        "floor": to_int(raw.get("floor")),
        "price": price,  # 만원
        "date": f"{y:04d}-{m:02d}-{d:02d}",
        "built": to_int(raw.get("buildYear")),
        "type": raw.get("dealingGbn", ""),  # 중개거래 / 직거래
        "cancel": raw.get("cdealType", "") == "O",
        "cancelDate": raw.get("cdealDay", ""),
        "rgstDate": raw.get("rgstDate", ""),
    }
    rec["id"] = "|".join(str(rec[k]) for k in ("dong", "jibun", "apt", "aptDong", "area", "floor", "price", "date"))
    return rec


def complex_key(rec):
    # 같은 단지, 같은 전용면적(반올림 ㎡)을 한 묶음으로 보고 최고가를 비교한다.
    return f"{rec['dong']}|{rec['jibun']}|{rec['apt']}|{round(rec['area'])}"


def months_back(n, today):
    out, y, m = [], today.year, today.month
    for _ in range(n):
        out.append(f"{y:04d}{m:02d}")
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    return out


def load_json(path, default):
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return default


# ---------------------------------------------------------------- 메인

def collect(months, key, mock=None):
    regions = all_regions()
    records, errors = {}, []
    for ym in months:
        for code in regions:
            try:
                raw_items = parse_items(Path(mock).read_bytes(), "mock")[0] if mock else fetch_month(code, ym, key)
            except Exception as e:  # 한 지역이 실패해도 나머지는 계속
                errors.append(str(e))
                continue
            for raw in raw_items:
                rec = normalize(raw, code, regions)
                if rec:
                    records[rec["id"]] = rec
            if mock:
                break  # 테스트에서는 같은 파일을 지역마다 반복하지 않는다
            time.sleep(0.05)
        print(f"{ym}: 누적 {len(records)}건, 오류 {len(errors)}건", flush=True)
    return list(records.values()), errors


def update_max_prices(max_prices, recs):
    for r in recs:
        if r["cancel"]:
            continue
        k = complex_key(r)
        cur = max_prices.get(k)
        if not cur or r["price"] > cur["price"]:
            max_prices[k] = {"price": r["price"], "date": r["date"]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--months", type=int, default=3, help="최근 몇 개월을 수집할지 (기본 3)")
    ap.add_argument("--backfill", type=int, default=0, help="최고가 표만 N개월로 채우기")
    ap.add_argument("--skip", type=int, default=0, help="backfill 때 최근 몇 개월을 건너뛸지 (이어받기용)")
    ap.add_argument("--mock", help="API 대신 읽을 XML 파일 (테스트용)")
    ap.add_argument("--today", help="기준일 YYYY-MM-DD (테스트용)")
    args = ap.parse_args()

    key = os.environ.get("DATA_GO_KR_KEY", "")
    if not key and not args.mock:
        sys.exit("DATA_GO_KR_KEY 환경변수에 공공데이터포털 인증키를 넣어 주세요.")

    now = datetime.now(KST)
    today = datetime.strptime(args.today, "%Y-%m-%d").replace(tzinfo=KST) if args.today else now
    today_s = today.strftime("%Y-%m-%d")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    max_prices = load_json(MAX_PRICES, {})

    if args.backfill:
        months = months_back(args.skip + args.backfill, today)[args.skip:]
        print(f"최고가 표 채우기: {months[-1]} ~ {months[0]} ({len(months)}개월)")
        recs, errors = collect(months, key, args.mock)
        update_max_prices(max_prices, recs)
        MAX_PRICES.write_text(json.dumps(max_prices, ensure_ascii=False), encoding="utf-8")
        print(f"최고가 표 {len(max_prices)}개 단지·면적 저장, 오류 {len(errors)}건")
        return

    recs, errors = collect(months_back(args.months, today), key, args.mock)
    if not recs and errors:
        print("\n".join(errors[:20]))
        sys.exit("모든 호출이 실패했어요. 인증키와 API 승인 상태를 확인해 주세요.")

    old = {r["id"]: r for r in load_json(LATEST, {}).get("trades", [])}
    first_run = not old
    new_recs = []
    for r in recs:
        prev = old.get(r["id"])
        if prev:
            for k in ("firstSeen", "newHigh", "prevMax", "prevMaxDate"):
                if k in prev:
                    r[k] = prev[k]
            continue
        r["firstSeen"] = today_s
        new_recs.append(r)

    # 신고가 판단: 새로 올라온 거래만, 이전 최고가와 비교
    for r in sorted(new_recs, key=lambda x: x["date"]):
        if r["cancel"]:
            continue
        cur = max_prices.get(complex_key(r))
        if cur:
            r["prevMax"], r["prevMaxDate"] = cur["price"], cur["date"]
            r["newHigh"] = r["price"] > cur["price"]
        update_max_prices(max_prices, [r])
    # 이미 있던 거래도 최고가 표에는 반영 (첫 실행 대비)
    update_max_prices(max_prices, recs)

    recs.sort(key=lambda r: (r["date"], r["firstSeen"]), reverse=True)
    week_ago = (today - timedelta(days=7)).strftime("%Y-%m-%d")
    live = [r for r in recs if not r["cancel"]]
    summary = {
        "newToday": 0 if first_run else sum(1 for r in recs if r["firstSeen"] == today_s),
        "newHighToday": sum(1 for r in recs if r.get("newHigh") and r["firstSeen"] == today_s),
        "cancelled": sum(1 for r in recs if r["cancel"] and r.get("cancelDate", "") >= week_ago.replace("-", ".")[2:]),
        "last7days": sum(1 for r in live if r["date"] >= week_ago),
        "total": len(live),
    }
    out = {
        "generatedAt": now.strftime("%Y-%m-%d %H:%M"),
        "today": today_s,
        "firstRun": first_run,
        "source": "국토교통부 아파트 매매 실거래가 상세 자료 (공공데이터포털)",
        "months": months_back(args.months, today),
        "summary": summary,
        "errors": len(errors),
        "trades": recs,
    }
    LATEST.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    MAX_PRICES.write_text(json.dumps(max_prices, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False))
    if errors:
        print(f"오류 {len(errors)}건 (앞 10건):\n" + "\n".join(errors[:10]))


if __name__ == "__main__":
    main()
