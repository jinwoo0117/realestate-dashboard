"""지역 수급 통계 (통계청 KOSIS 공유서비스 OpenAPI) → store/supply.json

- 미분양: 국토교통부 '시·군·구별 미분양현황' (116 / DT_MLTM_2082), 월별, 호
- 외지인 매입: 한국부동산원 '매입자거주지별 아파트매매거래현황' (408 / DT_408_2006_S0065), 월별, 호수
- 준공(입주) 물량: 국토교통부 '주택유형별 주택건설 준공실적(월계)' (116 / DT_MLTM_5373) 중 아파트, 시도별

모두 '통계값'이에요(실거래 한 건 한 건이 아님). 키는 Secret KOSIS_KEY.
"""
import argparse, datetime as dt, json, os, sys, time, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
from regions import SEOUL, INCHEON, GYEONGGI

API = "https://kosis.kr/openapi/Param/statisticsParameterData.do"
SIDO = {"11": ("서울", SEOUL), "28": ("인천", INCHEON), "41": ("경기", GYEONGGI)}
SIDO_FULL = {"서울특별시": "11", "서울": "11", "인천광역시": "28", "인천": "28", "경기도": "41", "경기": "41"}
KEY = os.environ.get("KOSIS_KEY", "")
DOWN = {"n": 0}  # 연결 실패가 이어지면 이번 실행은 그만 (다음 실행에서 이어 받음)


class Down(Exception):
    pass


def get(**q):
    q.update(method="getList", apiKey=KEY, format="json", jsonVD="Y")
    url = API + "?" + urllib.parse.urlencode(q)
    if DOWN["n"] >= 2:
        raise Down("KOSIS 연결이 계속 안 돼서 이번에는 멈춤")
    for i in range(2):
        try:
            with urllib.request.urlopen(url, timeout=90) as r:
                d = json.loads(r.read().decode("utf-8", "replace"))
            DOWN["n"] = 0
        except Exception as e:
            err = e
            DOWN["n"] += 1
            time.sleep(5)
            continue
        if isinstance(d, dict) and d.get("err"):
            raise RuntimeError(f"KOSIS err {d.get('err')}: {d.get('errMsg')}")
        return d
    raise err


def get_range(months, chunk, **q):
    rows = []
    for i in range(0, len(months), chunk):
        part = months[i:i + chunk]
        t0 = time.time()
        try:
            got = get(startPrdDe=part[0], endPrdDe=part[-1], **q)
        except RuntimeError as e:
            if "err 30" not in str(e):  # 30 = 그 기간 자료 없음 (아직 공표 전)
                raise
            got = []
        except Exception as e:  # noqa: BLE001  연결 실패: 받은 데까지만 쓰고 나머지는 다음 실행에서
            print(f"  {q.get('tblId')} {part[0]}~: 멈춤 ({e})", flush=True)
            if not rows:
                raise
            break
        rows += got
        print(f"  {q.get('tblId')} {part[0]}~{part[-1]}: {len(got)}줄, {time.time() - t0:.0f}초", flush=True)
        time.sleep(1)
    return rows


def months_back(n, end=None):
    end = end or dt.date.today()
    y, m = end.year, end.month
    out = []
    for _ in range(n):
        out.append(f"{y}{m:02d}")
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    return out[::-1]


def match_codes(sido, name):
    """KOSIS 지역 이름 → 우리 시군구 코드 목록. 정확히 맞으면 [code], '고양시'처럼 시 단위면 그 아래 구 전부."""
    regs = SIDO[sido][1]
    name = name.strip()
    exact = [c for c, n in regs.items() if n == name]
    if exact:
        return exact, False
    city = [c for c, n in regs.items() if n.split(" ")[0] == name]
    return city, bool(city)


def unsold(months):
    rows = get_range(months, 6, orgId="116", tblId="DT_MLTM_2082", itmId="ALL", objL1="ALL", objL2="ALL", prdSe="M")
    data, city_level = {}, {}
    for r in rows:
        sido = SIDO_FULL.get(r.get("C1_NM", ""))
        if not sido:
            continue
        ym, v = r["PRD_DE"], r.get("DT")
        try:
            v = int(float(v))
        except (TypeError, ValueError):
            continue
        nm = r.get("C2_NM", "")
        if nm in ("계", "합계", "소계"):
            data.setdefault(sido, {})[ym] = v
            continue
        codes, is_city = match_codes(sido, nm)
        for c in codes:
            data.setdefault(c, {})[ym] = v
            if is_city:
                city_level[c] = nm
    return {"months": months, "data": {k: [v.get(m) for m in months] for k, v in data.items()}, "cityLevel": city_level}


def buyers(months):
    # 40,000셀 제한 → 12개월씩, 호수 항목만
    rows = get_range(months, 3, orgId="408", tblId="DT_408_2006_S0065", itmId="13103114449T1", objL1="ALL", objL2="ALL", prdSe="M")
    # 시도 C1 코드 찾기 → 그 아래(코드가 시도 코드로 시작) 지역만
    sido_c1 = {}
    for r in rows:
        s = SIDO_FULL.get(r.get("C1_NM", ""))
        if s and len(r["C1"]) <= len(sido_c1.get(s, r["C1"] + "x")):
            sido_c1[s] = r["C1"]
    parts = {"매입자거주지": 0, "관할 시군구내": 1, "관할 시도내": 2, "관할 시도외 서울": 3, "관할 시도외 기타": 4}

    def sido_for(c1):
        for s, sc in sido_c1.items():
            if c1 == sc:
                return s, True
            if c1.startswith(sc):
                return s, False
        return None, False

    exact = set()
    for r in rows:
        s, top = sido_for(r["C1"])
        if s and not top:
            codes, is_city = match_codes(s, r.get("C1_NM", ""))
            if not is_city:
                exact.update(codes)
    data = {}
    for r in rows:
        idx = parts.get(r.get("C2_NM", ""))
        if idx is None:
            continue
        try:
            v = int(float(r.get("DT")))
        except (TypeError, ValueError):
            continue
        s, top = sido_for(r["C1"])
        if not s:
            continue
        if top:
            targets = [s]
        else:
            codes, is_city = match_codes(s, r.get("C1_NM", ""))
            targets = [c for c in codes if c not in exact] if is_city else codes
        for c in targets:
            data.setdefault(c, {}).setdefault(r["PRD_DE"], [None] * 5)[idx] = v
    return {"months": months, "parts": ["전체", "같은 시군구", "같은 시도 다른 시군구", "다른 시도: 서울", "다른 시도: 기타"],
            "data": {k: [v.get(m) for m in months] for k, v in data.items()}}


def completion(months):
    rows = get_range(months, 1, orgId="116", tblId="DT_MLTM_5373", itmId="ALL", objL1="ALL", objL2="ALL", objL3="ALL", objL4="ALL", prdSe="M")
    best = {}
    for r in rows:
        s = SIDO_FULL.get(r.get("C1_NM", ""))
        if not s or r.get("C2_NM") != "아파트":
            continue
        try:
            v = int(float(r.get("DT")))
        except (TypeError, ValueError):
            continue
        k = (s, r["PRD_DE"])
        best[k] = max(best.get(k, 0), v)  # 하위 항목보다 합계가 크므로 최댓값 = 아파트 전체
    data = {}
    for (s, ym), v in best.items():
        data.setdefault(s, {})[ym] = v
    return {"months": months, "data": {k: [v.get(m) for m in months] for k, v in data.items()}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    ap.add_argument("--months", type=int, default=36)
    ap.add_argument("--every-days", type=float, default=0.5)
    args = ap.parse_args()
    path = os.path.join(args.store, "supply.json")
    old = {}
    if os.path.exists(path):
        old = json.load(open(path, encoding="utf-8"))
        age = (dt.datetime.now() - dt.datetime.fromisoformat(old.get("checkedAt", "2000-01-01T00:00:00"))).total_seconds() / 86400
        if age < args.every_days:
            print(f"수급 통계: {age:.1f}일 전에 받음, 건너뜀")
            return
    if not KEY:
        print("KOSIS_KEY 없음: 수급 통계 건너뜀")
        return
    months = months_back(args.months + 2)  # 공표가 1~2달 늦어서 넉넉히
    out, ok = dict(old), 0
    for name, fn in (("unsold", unsold), ("buyers", buyers), ("completion", completion)):
        prev = old.get(name) or {}
        have = set(prev.get("months") or [])
        # 이미 받은 달은 건너뛰고, 최근 4달(수정·늦은 공표)만 다시 받음
        need = [m for m in months if m not in have or m in months[-4:]]
        try:
            d = fn(need)
        except Exception as e:  # noqa: BLE001
            print(f"수급 {name} 실패: {e}")
            continue
        merged = {}
        for src in (prev, d):
            for k, vals in (src.get("data") or {}).items():
                for m, v in zip(src.get("months") or [], vals):
                    if v is not None:
                        merged.setdefault(k, {})[m] = v
        all_m = [m for m in months if any(m in v for v in merged.values())]
        d["months"] = all_m
        d["data"] = {k: [v.get(m) for m in all_m] for k, v in merged.items()}
        if prev.get("cityLevel") or d.get("cityLevel"):
            d["cityLevel"] = {**(prev.get("cityLevel") or {}), **(d.get("cityLevel") or {})}
        out[name] = d
        ok += 1
        print(f"수급 {name}: 지역 {len(d['data'])}곳, {all_m[0] if all_m else '-'}~{all_m[-1] if all_m else '-'} (이번에 {len(need)}달 요청)")
    if not ok:
        print("수급 통계를 하나도 못 받았어요. 예전 자료를 그대로 둬요.")
        return
    out["checkedAt"] = dt.datetime.now().isoformat(timespec="seconds")
    out["source"] = "통계청 KOSIS (국토교통부 미분양주택현황보고·주택건설실적통계, 한국부동산원 부동산거래현황)"
    os.makedirs(args.store, exist_ok=True)
    json.dump(out, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    for k in ("11680", "41135", "41281", "28290", "11", "41"):
        print(" ", k, "미분양", (out.get("unsold", {}).get("data", {}).get(k) or [])[-3:],
              "매입", (out.get("buyers", {}).get("data", {}).get(k) or [])[-1:], "준공", (out.get("completion", {}).get("data", {}).get(k) or [])[-3:])


if __name__ == "__main__":
    main()
