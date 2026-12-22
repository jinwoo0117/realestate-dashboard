"""수도권 아파트 전월세 실거래 수집기 (전세가율·전세갭 계산용).

국토교통부_아파트 전월세 실거래가 자료 API를 호출해 store/rent/YYYYMM.json.gz 에 쌓아요.
매매 수집기(collect.py)의 호출·재시도 코드를 그대로 써요.
  1) 최근 2개월은 매번 다시 받고
  2) 최근 36개월 중 빠진 달을 한 번에 최대 --fill-limit 개월씩 채워요.
"""
import argparse
import gzip
import json
import os
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import collect  # noqa: E402

collect.API_URL = "https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent"
COLUMNS = ["sgg", "dong", "jibun", "apt", "area", "floor", "deposit", "rent", "date", "built", "kind", "term", "renew"]


def make_row(raw, code):
    dep = collect.to_int(raw.get("deposit"))
    area = collect.to_float(raw.get("excluUseAr"))
    y, m, d = (collect.to_int(raw.get(k)) for k in ("dealYear", "dealMonth", "dealDay"))
    if dep is None or not (area and y and m and d):
        return None
    return [raw.get("sggCd") or code, raw.get("umdNm", ""), raw.get("jibun", ""), raw.get("aptNm", ""),
            round(area, 2), collect.to_int(raw.get("floor")), dep, collect.to_int(raw.get("monthlyRent")) or 0,
            f"{y:04d}-{m:02d}-{d:02d}", collect.to_int(raw.get("buildYear")), raw.get("contractType", ""),
            raw.get("contractTerm", ""), 1 if raw.get("useRRRight", "") == "사용" else 0]


def path_of(store, ym):
    return store / "rent" / f"{ym}.json.gz"


def save(store, ym, rows):
    p = path_of(store, ym)
    p.parent.mkdir(parents=True, exist_ok=True)
    rows.sort(key=lambda r: (r[8], r[0], r[3]))
    with gzip.open(p, "wt", encoding="utf-8") as f:
        json.dump({"columns": COLUMNS, "rows": rows}, f, ensure_ascii=False, separators=(",", ":"))


def fetch(ym, key, errors):
    from concurrent.futures import ThreadPoolExecutor
    codes = list(collect.all_regions())

    def one(code):
        try:
            return code, collect.fetch_month(code, ym, key), None
        except (collect.QuotaExceeded, collect.Unreachable):
            raise
        except Exception as e:  # noqa: BLE001
            return code, [], e

    rows, failed = {}, []
    with ThreadPoolExecutor(max_workers=4) as ex:
        for code, items, err in ex.map(one, codes):
            if err:
                errors.append(f"{code} {ym}: {err}")
                failed.append(code)
                continue
            for raw in items:
                r = make_row(raw, code)
                if r:
                    rows["|".join(map(str, r))] = r
    return list(rows.values()), failed


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    ap.add_argument("--recent", type=int, default=2)
    ap.add_argument("--history", type=int, default=36)
    ap.add_argument("--fill-limit", type=int, default=12)
    args = ap.parse_args()
    key = os.environ.get("DATA_GO_KR_KEY", "")
    if not key:
        sys.exit("DATA_GO_KR_KEY가 없어요")
    store = Path(args.store)
    months = collect.months_back(args.history, datetime.now(collect.KST))
    errors, done, stopped = [], 0, False
    try:
        for ym in months[:args.recent]:
            rows, failed = fetch(ym, key, errors)
            if failed and not path_of(store, ym).exists():
                print(f"전월세 {ym}: 실패 지역 {len(failed)}곳이라 저장 안 함")
                continue
            if failed:  # 실패한 지역은 예전 자료 유지
                with gzip.open(path_of(store, ym), "rt", encoding="utf-8") as f:
                    rows += [r for r in json.load(f)["rows"] if r[0] in failed]
            save(store, ym, rows)
            print(f"전월세 {ym}: {len(rows)}건")
        for ym in [m for m in months[args.recent:] if not path_of(store, m).exists()][:args.fill_limit]:
            rows, failed = fetch(ym, key, errors)
            if failed:
                print(f"전월세 {ym}: 실패 지역 {len(failed)}곳이라 저장 안 함 (다음에 다시)")
                continue
            save(store, ym, rows)
            done += 1
            print(f"전월세 {ym}: 과거 자료 {len(rows)}건 저장", flush=True)
    except (collect.QuotaExceeded, collect.Unreachable) as e:
        stopped = True
        print(f"전월세 수집 멈춤: {e}")
    have = [m for m in months if path_of(store, m).exists()]
    print(f"전월세 보관 {len(have)}/{len(months)}개월, 오류 {len(errors)}건")
    for e in errors[:5]:
        print("  ", e)
    if stopped:
        sys.exit(1)  # 고장 알림이 알아채도록 실패로 끝낸다


if __name__ == "__main__":
    main()
