"""학교 정보 수집 (학교알리미 정보공시 오픈API).

초·중학교의 위치, 학생 수, 학급당 학생 수, 전입·전출 학생 수를 받아 store/schools.json에 저장해요.
공시 자료는 1년에 한두 번 바뀌어서, 저장한 지 20일이 안 됐으면 다시 받지 않아요.
특목고·자사고 진학률 같은 졸업생 진로 자료는 오픈API로 제공되지 않아 넣지 않았어요.
"""
import argparse
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from regions import LEGACY, all_regions  # noqa: E402

URL = "https://www.schoolinfo.go.kr/openApi.do"
LEVELS = {"02": "초", "03": "중", "04": "고"}


def call(key, params, tries=3):
    q = urllib.parse.urlencode({"apiKey": key, **params})
    for i in range(tries):
        try:
            req = urllib.request.Request(URL + "?" + q, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode("utf-8", "replace"))
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(3 * (i + 1))
    raise err


def num(x):
    try:
        return float(str(x).strip())
    except (TypeError, ValueError):
        return None


def fetch_sgg(key, sgg, level, year):
    out = {}
    base = call(key, {"apiType": "0", "schulKndCode": level, "sidoCode": sgg[:2], "sggCode": sgg}).get("list") or []
    for r in base:
        if r.get("ABSCH_YN") == "Y" or r.get("BNHH_YN") == "Y":
            continue
        out[r["SCHUL_CODE"]] = {
            "code": r["SCHUL_CODE"], "name": r["SCHUL_NM"], "level": LEVELS[level], "sgg": (r.get("ADRCD_CD") or sgg)[:5],
            "addr": r.get("SCHUL_RDNMA") or "", "lat": num(r.get("LTTUD")), "lng": num(r.get("LGTUD")),
            "found": r.get("FOND_SC_CODE"), "coedu": r.get("COEDU_SC_CODE"), "home": r.get("HMPG_ADRES") or "",
        }
    for api, fields in (("09", {"students": "COL_S_SUM", "classes": "COL_C_SUM", "perClass": "COL_SUM", "perTeacher": "TEACH_CAL"}),
                        ("10", {"total": "STDNT_SUM", "moveIn": "MVIN_SUM", "moveOut": "MVT_SUM"})):
        got = []
        for y in (year, year - 1):
            d = call(key, {"apiType": api, "schulKndCode": level, "sidoCode": sgg[:2], "sggCode": sgg, "pbanYr": str(y)})
            got = d.get("list") or []
            if got:
                break
        for r in got:
            s = out.get(r["SCHUL_CODE"])
            if s:
                for k, f in fields.items():
                    s[k] = num(r.get(f))
                s[f"year{api}"] = y
    return list(out.values())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    key = os.environ.get("SCHOOLINFO_KEY", "").strip()
    path = Path(args.store) / "schools.json"
    if not key:
        print("SCHOOLINFO_KEY가 없어 학교 정보를 건너뛰어요")
        return
    if path.exists() and not args.force:
        old = json.loads(path.read_text(encoding="utf-8"))
        has_all = {s["level"] for s in old["schools"]} >= set(LEVELS.values())  # 학교급이 새로 늘면 바로 다시 받음
        if has_all and datetime.now() - datetime.strptime(old["updatedAt"][:10], "%Y-%m-%d") < timedelta(days=20):
            print(f"학교 정보는 {old['updatedAt']}에 받아서 이번엔 건너뛰어요")
            return
    codes = sorted(set(all_regions()) | set(LEGACY))
    year = datetime.now().year
    jobs = [(c, lv) for c in codes for lv in LEVELS]
    schools, errors = {}, []

    def run(job):
        try:
            return fetch_sgg(key, job[0], job[1], year)
        except Exception as e:  # noqa: BLE001
            errors.append(f"{job}: {e}")
            return []

    with ThreadPoolExecutor(4) as ex:
        for lst in ex.map(run, jobs):
            for s in lst:
                schools[s["code"]] = s
    print(f"학교 {len(schools)}곳 (초 {sum(s['level'] == '초' for s in schools.values())}, "
          f"중 {sum(s['level'] == '중' for s in schools.values())}, 고 {sum(s['level'] == '고' for s in schools.values())}), 실패 {len(errors)}건")
    for e in errors[:5]:
        print("  ", e)
    if len(schools) < 500:
        print("받은 학교가 너무 적어 저장하지 않아요")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"updatedAt": datetime.now().strftime("%Y-%m-%d %H:%M"),
                                "schools": sorted(schools.values(), key=lambda s: s["code"])},
                               ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
