"""수도권 아파트 매매 실거래가 수집기.

국토교통부_아파트 매매 실거래가 상세 자료 API를 직접 호출해서
월별 원자료를 STORE/archive/YYYYMM.json.gz 에 쌓는다.
STORE 폴더는 GitHub의 data 브랜치에 따로 보관한다 (main 브랜치 기록이 커지지 않게).

매 실행마다
  1) 최근 3개월은 다시 받아서 새로 올라온 거래·해제를 반영하고
  2) 최근 60개월 중 아직 없는 달을 최신 달부터 채우고 (한도 초과면 다음 날 이어서)
  3) 더 오래된 달은 확인한 지 가장 오래된 순서로 몇 달씩 다시 받아 늦은 해제를 반영한다.

최근 3개월을 다 받지 못하면 meta.json의 tradeDay·updatedAt을 그대로 두고 실패(종료 코드 1)로 끝난다.
그래야 화면의 '자료가 오래됐어요' 띠와 고장 알림이 제대로 뜬다.

사용법:
    export DATA_GO_KR_KEY=발급받은_일반인증키(Decoding)
    python scripts/collect.py --store store
    python scripts/collect.py --store store --mock FILE   # API 없이 XML로 테스트
"""

import argparse
import gzip
import http.client
from concurrent.futures import ThreadPoolExecutor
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
from regions import all_regions  # noqa: E402

API_URL = "https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev"
KST = timezone(timedelta(hours=9))
ROWS = 1000

# 월별 파일의 열 순서. 화면용 집계(build.py)도 이 순서를 쓴다.
COLUMNS = ["sgg", "q", "dong", "jibun", "apt", "aptDong", "area", "floor", "price", "date",
           "built", "type", "cancel", "cancelDate", "firstSeen", "newHigh", "prevMax"]
C = {name: i for i, name in enumerate(COLUMNS)}


class QuotaExceeded(Exception):
    pass


class Unreachable(Exception):
    pass


FAIL_STREAK = [0]  # 연결 실패가 연달아 이어지면 일찍 멈춘다


# ---------------------------------------------------------------- API 호출

def fetch_xml(code, ym, page, key):
    params = urllib.parse.urlencode({
        "serviceKey": key, "LAWD_CD": code, "DEAL_YMD": ym,
        "pageNo": page, "numOfRows": ROWS,
    })
    last_err = None
    for attempt in range(5):
        try:
            with urllib.request.urlopen(f"{API_URL}?{params}", timeout=20) as resp:
                FAIL_STREAK[0] = 0
                return resp.read()
        except (urllib.error.URLError, http.client.HTTPException, OSError) as e:
            # 'Remote end closed connection' 같은 끊김도 다시 시도한다
            last_err = e
            time.sleep([3, 6, 12, 20, 0][attempt])
    FAIL_STREAK[0] += 1
    if FAIL_STREAK[0] >= 10:
        raise Unreachable(f"공공데이터포털 서버에 10번 연달아 연결하지 못했어요 ({last_err})")
    raise RuntimeError(f"{code} {ym} p{page}: 연결 실패 ({last_err})")


def parse_items(xml_bytes, where):
    root = ET.fromstring(xml_bytes)
    code = (root.findtext(".//resultCode") or root.findtext(".//returnReasonCode") or "").strip()
    if code not in ("000", "00", ""):
        msg = (root.findtext(".//resultMsg") or root.findtext(".//returnAuthMsg") or "").strip()
        if code == "22" or "LIMITED" in msg:
            raise QuotaExceeded(f"{where}: 하루 호출 한도 초과 ({msg})")
        raise RuntimeError(f"{where}: API 오류 {code} {msg}")
    total = int(root.findtext(".//totalCount") or 0)
    items = [{c.tag: (c.text or "").strip() for c in item} for item in root.iter("item")]
    return items, total


def fetch_month(code, ym, key, mock=None):
    if mock:  # 테스트: 파일 하나, 또는 폴더 안의 YYYYMM.xml
        p = Path(mock)
        if p.is_dir():
            p = p / f"{ym}.xml"
            if not p.exists():
                return []
        return parse_items(p.read_bytes(), "mock")[0]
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


def make_row(raw, queried_code):
    price = to_int(raw.get("dealAmount"))
    area = to_float(raw.get("excluUseAr"))
    y, m, d = (to_int(raw.get(k)) for k in ("dealYear", "dealMonth", "dealDay"))
    if not (price and area and y and m and d):
        return None
    rec = {
        "sgg": raw.get("sggCd") or queried_code, "q": queried_code,
        "dong": raw.get("umdNm", ""), "jibun": raw.get("jibun", ""), "apt": raw.get("aptNm", ""),
        "aptDong": raw.get("aptDong", ""), "area": round(area, 2), "floor": to_int(raw.get("floor")),
        "price": price, "date": f"{y:04d}-{m:02d}-{d:02d}", "built": to_int(raw.get("buildYear")),
        "type": raw.get("dealingGbn", ""), "cancel": 1 if raw.get("cdealType", "") == "O" else 0,
        "cancelDate": raw.get("cdealDay", ""), "firstSeen": "", "newHigh": 0, "prevMax": None,
    }
    return [rec[c] for c in COLUMNS]


def deal_key(r):
    """같은 계약인지 가리는 이름표. 아파트 동(aptDong)은 등기가 끝난 뒤에야 채워져서 넣지 않는다."""
    return "|".join(str(r[C[k]]) for k in ("dong", "jibun", "apt", "area", "floor", "price", "date"))


def index_rows(rows):
    """한 지역에서 받은 줄마다 겹치지 않는 이름을 붙인다.

    조건이 똑같은 거래가 두 건이면 둘 다 남기고, 해제 뒤 다시 신고한 거래도 해제 줄과 새 줄을 따로 남긴다.
    """
    seen, out = {}, {}
    for r in rows:
        k = (deal_key(r), r[C["aptDong"]], r[C["cancel"]])
        seen[k] = seen.get(k, 0) + 1
        out[k + (seen[k],)] = r
    return out


def match_old(fresh, old):
    """새로 받은 줄마다 예전에 보관한 같은 거래를 찾는다. 돌려주는 값: [(새 줄, 예전 줄 또는 None)]

    같은 조건이 여럿이면 해제 여부와 동이 같은 것부터 짝짓는다. 조건이 같은 예전 거래가 하나라도 있으면
    (동이 뒤늦게 채워진 경우, 해제 뒤 재신고) 새 거래로 세지 않는다.
    """
    groups = {}
    for r in old:
        groups.setdefault(deal_key(r), []).append(r)
    left = {k: list(v) for k, v in groups.items()}
    pairs = []
    for r in fresh:
        k = deal_key(r)
        if k not in groups:
            pairs.append((r, None))
            continue
        pool = left[k] or groups[k]
        best = max(pool, key=lambda o: (o[C["cancel"]] == r[C["cancel"]], o[C["aptDong"]] == r[C["aptDong"]]))
        if left[k]:
            left[k].remove(best)
        pairs.append((r, best))
    return pairs


def is_market(r):
    """시세 계산에 쓰는 거래인지. 해제된 거래와 직거래(가족 간 저가 거래가 섞임)는 뺀다."""
    return not r[C["cancel"]] and r[C["type"]] != "직거래"


def complex_key(r):
    # 같은 단지, 같은 전용면적(반올림 ㎡)을 한 묶음으로 본다. 시군구 코드는 개편 때 바뀌어서 뺀다.
    return f"{r[C['dong']]}|{r[C['jibun']]}|{r[C['apt']]}|{round(r[C['area']])}"


def stored_months(store):
    return sorted((p.name[:6] for p in (store / "archive").glob("*.json.gz")), reverse=True)


def months_back(n, today):
    out, y, m = [], today.year, today.month
    for _ in range(n):
        out.append(f"{y:04d}{m:02d}")
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    return out


# ---------------------------------------------------------------- 저장소

def month_path(store, ym):
    return store / "archive" / f"{ym}.json.gz"


def load_month(store, ym):
    p = month_path(store, ym)
    if not p.exists():
        return None
    with gzip.open(p, "rt", encoding="utf-8") as f:
        data = json.load(f)
    idx = [data["columns"].index(c) if c in data["columns"] else None for c in COLUMNS]
    return [[row[i] if i is not None else None for i in idx] for row in data["rows"]]


def save_month(store, ym, rows):
    p = month_path(store, ym)
    p.parent.mkdir(parents=True, exist_ok=True)
    rows.sort(key=lambda r: (r[C["date"]], r[C["sgg"]], r[C["apt"]]))
    with gzip.open(p, "wt", encoding="utf-8") as f:
        json.dump({"columns": COLUMNS, "rows": rows}, f, ensure_ascii=False, separators=(",", ":"))


def max_table(store, months):
    table = {}
    for ym in months:
        for r in load_month(store, ym) or []:
            if not is_market(r):
                continue
            k = complex_key(r)
            if r[C["price"]] > table.get(k, 0):
                table[k] = r[C["price"]]
    return table


# ---------------------------------------------------------------- 메인

def fetch_all_regions(ym, key, mock, errors, workers=4):
    """한 달치 전 지역 수집 (지역 4곳씩 동시에). 실패한 지역 코드 목록도 돌려준다."""
    codes = list(all_regions())
    if mock:
        codes = codes[:1]  # 테스트에서는 같은 파일을 지역마다 반복하지 않는다

    def one(code):
        try:
            return code, fetch_month(code, ym, key, mock), None
        except (QuotaExceeded, Unreachable):
            raise
        except Exception as e:  # 한 지역이 실패해도 나머지는 계속
            return code, [], e

    rows, failed = {}, []
    with ThreadPoolExecutor(max_workers=workers) as ex:
        for code, items, err in ex.map(one, codes):
            if err:
                errors.append(f"{code} {ym}: {err}")
                failed.append(code)
                continue
            made = [r for r in (make_row(raw, code) for raw in items) if r]
            rows.update(index_rows(made))
    return list(rows.values()), failed


def refresh_month(store, ym, key, mock, errors, today_s=None, prior_max=None, count_all_new=False):
    """한 달을 다시 받아 보관 자료와 합친다. 돌려주는 값: (건수, 새 거래 수, 실패 지역, 저장했는지)

    today_s를 주면 처음 보는 거래에 '처음 본 날'과 신고가 표시를 붙인다(최근 달). 오래된 달은 주지 않는다.
    """
    old = load_month(store, ym)
    if old is None and count_all_new:
        old = []  # 달이 바뀐 첫날: 새 달의 거래도 '새 거래'로 센다
    fresh, failed = fetch_all_regions(ym, key, mock, errors)
    if old is None and failed:
        return 0, 0, failed, False
    kept = [r for r in old or [] if r[C["q"]] in failed]  # 이번에 실패한 지역은 예전 자료를 그대로 둔다
    if len(old or []) >= 500 and len(fresh) + len(kept) < 0.8 * len(old):
        errors.append(f"{ym}: 받은 거래가 보관된 것보다 너무 적어서({len(fresh)} < {len(old)}) 덮어쓰지 않음")
        return len(old), 0, failed, False
    new_count = 0
    for r, prev in match_old(fresh, old or []):
        if prev:  # 이미 본 거래: 처음 본 날짜와 신고가 표시는 유지, 해제 여부는 새로 반영
            for k in ("firstSeen", "newHigh", "prevMax"):
                r[C[k]] = prev[C[k]]
        elif old is not None and today_s:  # 이 달을 전에 받은 적이 있을 때만 '새 거래'로 본다
            r[C["firstSeen"]] = today_s
            new_count += 1
            pm = (prior_max or {}).get(complex_key(r))
            if pm and is_market(r):
                r[C["prevMax"]] = pm
                r[C["newHigh"]] = 1 if r[C["price"]] > pm else 0
    rows = fresh + kept
    save_month(store, ym, rows)
    return len(rows), new_count, failed, True


def read_meta(store):
    p = store / "meta.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def last_trade_day(store, meta):
    """실거래를 끝까지 받은 마지막 날. 예전 meta.json에는 없어서 '처음 본 날' 중 가장 늦은 날로 대신한다."""
    if "tradeDay" in meta:
        return meta["tradeDay"]
    days = [r[C["firstSeen"]] for ym in stored_months(store)[:3] for r in load_month(store, ym) if r[C["firstSeen"]]]
    return max(days, default=None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    ap.add_argument("--recent", type=int, default=3, help="매번 다시 받을 최근 개월 수")
    ap.add_argument("--history", type=int, default=60, help="보관할 전체 개월 수")
    ap.add_argument("--fill-limit", type=int, default=60, help="한 번에 새로 채울 최대 개월 수")
    ap.add_argument("--sweep", type=int, default=4, help="늦은 해제를 찾으려고 다시 받을 오래된 달 수")
    ap.add_argument("--if-needed", action="store_true", help="오늘 이미 끝까지 받았으면 건너뛴다 (오후 재시도용)")
    ap.add_argument("--mock", help="API 대신 읽을 XML 파일 (테스트용)")
    ap.add_argument("--today", help="기준일 YYYY-MM-DD (테스트용)")
    args = ap.parse_args()

    key = os.environ.get("DATA_GO_KR_KEY", "")
    if not key and not args.mock:
        sys.exit("DATA_GO_KR_KEY 환경변수에 공공데이터포털 인증키를 넣어 주세요.")

    store = Path(args.store)
    today = datetime.strptime(args.today, "%Y-%m-%d").replace(tzinfo=KST) if args.today else datetime.now(KST)
    today_s = today.strftime("%Y-%m-%d")
    all_months = months_back(args.history, today)
    recent = all_months[:args.recent]
    errors, log = [], []
    old_meta = read_meta(store)
    trade_day = last_trade_day(store, old_meta)
    checked = dict(old_meta.get("checked", {}))  # 오래된 달을 마지막으로 다시 확인한 날
    if args.if_needed and trade_day == today_s:
        print("오늘 실거래는 이미 끝까지 받아서 건너뛰어요")
        return

    # 신고가 비교 기준: 이번 실행 전까지 보관된 모든 거래의 단지·면적별 최고가
    # (보관 파일은 지우지 않으니 60개월이 지난 달의 최고가도 계속 비교에 들어간다)
    prior_max = max_table(store, stored_months(store))
    had_any = bool(stored_months(store))
    n_regions = 1 if args.mock else len(all_regions())
    good = []  # 이번에 제대로 받은 최근 달

    try:
        # 1) 최근 몇 달은 매번 다시 받는다
        for ym in recent:
            n, new_count, failed, saved = refresh_month(
                store, ym, key, args.mock, errors, today_s, prior_max, had_any and ym == all_months[0])
            if saved and len(failed) <= n_regions * 0.1:
                good.append(ym)
            log.append(f"{ym}: {n}건 (새 거래 {new_count}건, 실패 지역 {len(failed)}곳)" if saved else
                       f"{ym}: 제대로 받지 못해 저장하지 않음 (다음 실행에서 다시)")
            print(log[-1], flush=True)

        # 2) 아직 없는 과거 달 채우기 (최신 달부터)
        missing = [ym for ym in all_months[args.recent:] if not month_path(store, ym).exists()]
        for ym in missing[:args.fill_limit]:
            n, _, failed, saved = refresh_month(store, ym, key, args.mock, errors)
            if saved:
                checked[ym] = today_s
            log.append(f"{ym}: 과거 자료 {n}건 저장" if saved else
                       f"{ym}: 실패 지역 {len(failed)}곳이라 저장하지 않음 (다음 실행에서 다시)")
            print(log[-1], flush=True)

        # 3) 오래된 달을 돌아가며 다시 받아 늦게 신고된 해제를 반영 (하루 4달이면 약 2주에 한 바퀴)
        rest = [ym for ym in stored_months(store) if ym not in recent and checked.get(ym) != today_s]
        rest.sort(key=lambda ym: checked.get(ym, ""))  # 같은 날이면 최신 달부터 (정렬이 순서를 지킨다)
        for ym in rest[:args.sweep]:
            before = sum(r[C["cancel"]] for r in load_month(store, ym))
            n, _, failed, saved = refresh_month(store, ym, key, args.mock, errors)
            if saved and not failed:
                checked[ym] = today_s
            after = sum(r[C["cancel"]] for r in load_month(store, ym))
            log.append(f"{ym}: 다시 확인 {n}건, 해제 {before}건에서 {after}건 (실패 지역 {len(failed)}곳)")
            print(log[-1], flush=True)
    except QuotaExceeded as e:
        log.append(f"하루 호출 한도에 걸려 여기서 멈춤. 남은 달은 다음 실행에서 이어서 받아요. ({e})")
        print(log[-1], flush=True)
    except Unreachable as e:
        log.append(f"서버 연결이 안 돼서 멈춤. 다음 실행에서 다시 시도해요. ({e})")
        print(log[-1], flush=True)

    ok = len(good) == len(recent)
    now = datetime.now(KST).strftime("%Y-%m-%d %H:%M")
    same_day = trade_day == today_s
    meta = {
        "updatedAt": now if ok else old_meta.get("updatedAt") if "tradeDay" in old_meta else trade_day,
        "checkedAt": now,
        "tradeDay": today_s if ok else trade_day,  # 실거래를 끝까지 받은 마지막 날
        "prevTradeDay": old_meta.get("prevTradeDay") if same_day or not ok else trade_day,
        "ok": ok,
        "months": stored_months(store),
        "missing": [ym for ym in all_months if not month_path(store, ym).exists()],
        "checked": checked,
        "errors": len(errors),
        "log": log,
    }
    store.mkdir(parents=True, exist_ok=True)
    (store / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    if errors:
        print(f"오류 {len(errors)}건 (앞 10건):\n" + "\n".join(errors[:10]))
    if not meta["months"]:
        sys.exit("저장된 자료가 없어요. 인증키와 API 승인 상태를 확인해 주세요.")
    if not ok:
        sys.exit(f"최근 {len(recent)}개월 가운데 {len(good)}개월만 제대로 받았어요. 다음 실행에서 다시 시도해요.")


if __name__ == "__main__":
    main()
