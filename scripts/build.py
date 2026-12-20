"""보관된 월별 원자료(STORE/archive)로 대시보드용 집계 파일을 만든다.

만드는 파일 (OUT 폴더):
  latest.json        최근 3개월 거래 목록과 요약 카드 숫자
  regions.json       시군구·시도별 월별 거래량과 중위 평당가, 면적대 히트맵
  ranking.json       단지·면적별 최고점 대비 최근 가격 (하락률 순위)
  complexes.json     단지 검색용 목록
  complex/SGG.json   시군구별 단지 상세 (면적별 월별 시세, 최근 거래)

사용법: python scripts/build.py --store store --out site/data
"""

import argparse
import hashlib
import json
import math
import statistics

import build_extra as bx
import sys
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from collect import C, load_month, months_back  # noqa: E402
from regions import LEGACY, all_regions, sido_of  # noqa: E402

PYEONG = 3.3058
BUCKETS = [("~60㎡", 0, 60), ("60~85㎡", 60, 85), ("85~135㎡", 85, 135), ("135㎡~", 135, 1e9)]
REGIONS = all_regions()


def bucket_of(area):
    for name, lo, hi in BUCKETS:
        if lo < area <= hi or (lo == 0 and area <= hi):
            return name
    return BUCKETS[-1][0]


def med(xs):
    return round(statistics.median(xs)) if xs else None


def cid_of(base):
    return hashlib.md5(base.encode("utf-8")).hexdigest()[:10]


def dump(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def match_sgg(addr, sido):
    """공급 위치 주소에서 시군구 코드를 찾는다. 못 찾으면 None."""
    if not addr:
        return None
    a = addr.replace(" ", "")
    best = None
    for code, name in REGIONS.items():
        if code in LEGACY or sido_of(code) != sido:
            continue
        if name.replace(" ", "") in a and (best is None or len(name) > len(REGIONS[best])):
            best = code
    return best


def build_apply(store, out, regions_out, today):
    p = store / "apply.json"
    if not p.exists():
        dump(out / "apply.json", {"updatedAt": None, "notices": []})
        return
    src = json.loads(p.read_text(encoding="utf-8"))
    rows = []
    for n in src["notices"].values():
        sgg = match_sgg(n.get("addr"), n.get("sido"))
        n["sgg"] = sgg
        ref = regions_out.get(sgg) if sgg else None
        ref_key = sgg if ref else n.get("sido")
        ref = regions_out.get(ref_key) or {}
        n["ref"] = {"key": ref_key, "name": ref.get("name", ref_key), "newPpy": (ref.get("newPpy") or [0, None])[1]}
        for t in n.get("types", []):
            try:
                excl = float(str(t.get("type") or "").lstrip("0")[:6].rstrip("ABCDEFGHIJKLMNOPQRSTUVWXYZ") or 0)
            except ValueError:
                excl = 0
            t["excl"] = round(excl, 2) if excl else None
            price = int(str(t.get("price") or 0).replace(",", "") or 0)
            t["price"] = price or None
            t["ppy"] = round(price / (excl / PYEONG)) if price and excl else None
        rows.append(n)
    rows.sort(key=lambda n: (n.get("dates", {}).get("notice") or ""), reverse=True)
    dump(out / "apply.json", {"updatedAt": src.get("updatedAt"), "today": today, "notices": rows})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    ap.add_argument("--out", default="site/data")
    ap.add_argument("--recent", type=int, default=3)
    args = ap.parse_args()

    store, out = Path(args.store), Path(args.out)
    meta_path = store / "meta.json"
    if meta_path.exists():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
    else:  # 수집이 중간에 끊겨 meta가 없을 때: 보관된 달로 다시 만든다
        have = sorted(p.name[:6] for p in (store / "archive").glob("*.json.gz"))
        now = datetime.now()
        meta = {"today": now.strftime("%Y-%m-%d"), "updatedAt": now.strftime("%Y-%m-%d %H:%M"),
                "months": have, "missing": []}
    today = meta["today"]
    today_d = datetime.strptime(today, "%Y-%m-%d")
    months = sorted(meta["months"], reverse=True)  # 최신 달부터
    recent = set(months_back(args.recent, today_d))

    # 1) 모두 읽기 (최신 달부터)
    data = [(ym, load_month(store, ym) or []) for ym in months]

    # 2) 개편 전 코드로 받은 거래는 같은 단지의 현재 시군구로 옮긴다
    current_sgg = {}
    for _, rows in data:
        for r in rows:
            base = f"{r[C['dong']]}|{r[C['jibun']]}|{r[C['apt']]}"
            if base not in current_sgg and r[C["sgg"]] not in LEGACY:
                current_sgg[base] = r[C["sgg"]]

    def sgg_for(r, base):
        return current_sgg.get(base) or r[C["sgg"]]

    # 3) 집계
    latest_rows = []
    complexes = {}  # base -> info
    by_area = defaultdict(lambda: defaultdict(list))  # (base, area) -> ym -> [prices]
    trades_by_base = defaultdict(list)
    reg_month = defaultdict(lambda: defaultdict(lambda: [[], []]))  # region -> ym -> [prices, pyeong prices]
    heat = defaultdict(lambda: defaultdict(lambda: [[], []]))  # sgg -> bucket -> [prices, pyeong]
    new_ppy = defaultdict(list)  # 준공 5년 이내 아파트의 최근 3개월 평당가
    new_since = today_d.year - 5

    for ym, rows in data:
        for r in rows:
            base = f"{r[C['dong']]}|{r[C['jibun']]}|{r[C['apt']]}"
            sgg = sgg_for(r, base)
            cid = cid_of(base)
            area, price, cancel = r[C["area"]], r[C["price"]], r[C["cancel"]]
            info = complexes.setdefault(base, {
                "cid": cid, "sgg": sgg, "apt": r[C["apt"]], "dong": r[C["dong"]],
                "jibun": r[C["jibun"]], "built": r[C["built"]], "n": 0,
            })
            if ym in recent:
                latest_rows.append([sgg, r[C["dong"]], r[C["apt"]], area, r[C["floor"]], price, r[C["date"]],
                                    r[C["type"]], cancel, r[C["cancelDate"]], r[C["firstSeen"]],
                                    r[C["newHigh"]], r[C["prevMax"]], cid, (base, round(area))])
            if len(trades_by_base[base]) < 300:
                trades_by_base[base].append([r[C["date"]], area, r[C["floor"]], price, r[C["aptDong"]],
                                             r[C["type"]], cancel])
            if cancel:
                continue
            info["n"] += 1
            by_area[(base, round(area))][ym].append((price, r[C["date"]], r[C["floor"]]))
            ppy = price / (area / PYEONG)
            if sgg not in LEGACY:
                for key in (sgg, sido_of(sgg), "수도권"):
                    reg_month[key][ym][0].append(price)
                    reg_month[key][ym][1].append(ppy)
                if ym in recent and (r[C["built"]] or 0) >= new_since:
                    for key in (sgg, sido_of(sgg), "수도권"):
                        new_ppy[key].append(ppy)
                if ym in recent:
                    for b in (bucket_of(area), "전체"):
                        for key in (sgg, sido_of(sgg), "수도권"):
                            heat[key][b][0].append(price)
                            heat[key][b][1].append(ppy)

    # 3-1) 최근 거래마다 같은 단지·면적의 보관 기간 최고가를 붙인다 (주요 거래·하락 순위용)
    peaks = {k: max(p for ym in v for p, _, _ in v[ym]) for k, v in by_area.items()}
    hist = bx.unit_history(by_area)
    pm_all = bx.prev_max_table(hist)
    since6 = (today_d - timedelta(days=183)).strftime("%Y-%m-%d")
    rents, rent_months = bx.load_rents(store, (today_d - timedelta(days=1100)).strftime("%Y-%m-%d"))
    jr = bx.jeonse_ratio(hist, rents, since6)
    for x in latest_rows:
        u = x[14]
        x[14] = peaks.get(u)
        x.append(pm_all.get((u, x[6], x[5])))  # 보관 기간 안에서 이 거래 직전까지의 최고가
        x.append(jr.get(u))                    # 같은 단지·면적 최근 6개월 전세가율

    # 3-2) 실거래 기반 가격지수: 같은 단지·같은 면적이 이번 달과 직전 비교 달에 모두 거래된 경우만 짝지어
    #      가격 비율의 중앙값으로 지수를 이어 붙인다(첫 달 = 100). 통계값이며 공식 지수가 아님.
    unit_key = defaultdict(set)
    for (base, a) in by_area:
        sgg = complexes[base]["sgg"]
        if sgg in LEGACY:
            continue
        for key in (sgg, sido_of(sgg), "수도권"):
            unit_key[key].add((base, a))
    idx_out = {}
    asc = sorted(months)
    meds_all = {u: {ym: statistics.median([p for p, _, _ in v[ym]]) for ym in v} for u, v in by_area.items()}
    for key, units in unit_key.items():
        need = 8 if key in REGIONS else 20
        meds = meds_all
        series, last_ym, level = [], None, 100.0
        for ym in asc:
            if last_ym is None:
                if sum(1 for u in units if ym in meds[u]) >= need:
                    last_ym = ym
                    series.append([ym, 100.0, 0])
                continue
            ratios = [math.log(meds[u][ym] / meds[u][last_ym]) for u in units if ym in meds[u] and last_ym in meds[u]]
            if len(ratios) >= need:
                level *= math.exp(statistics.median(ratios))
                series.append([ym, round(level, 2), len(ratios)])
                last_ym = ym
        if len(series) >= 6:
            idx_out[key] = series

    # 4) latest.json
    week_ago = (today_d - timedelta(days=7)).strftime("%Y-%m-%d")
    cancel_since = (today_d - timedelta(days=7)).strftime("%y.%m.%d")
    latest_rows.sort(key=lambda x: (x[6], x[10] or ""), reverse=True)
    live = [x for x in latest_rows if not x[8]]
    summary = {
        "newToday": sum(1 for x in latest_rows if x[10] == today),
        "newHighToday": sum(1 for x in latest_rows if x[11] and x[10] == today),
        "cancelled": sum(1 for x in latest_rows if x[8] and (x[9] or "") >= cancel_since),
        "last7days": sum(1 for x in live if x[6] >= week_ago),
        "total": len(live),
        "dropToday": sum(1 for x in latest_rows if x[10] == today and not x[8] and x[12] and x[5] < x[12]),
    }
    dump(out / "latest.json", {
        "generatedAt": meta["updatedAt"], "today": today,
        "tracking": any(x[10] for x in latest_rows),
        "months": sorted(recent), "summary": summary,
        "historyMonths": len(months), "missingMonths": meta.get("missing", []),
        "source": "국토교통부 아파트 매매 실거래가 상세 자료 (공공데이터포털)",
        "regionNames": {k: v for k, v in REGIONS.items()},
        "columns": ["sgg", "dong", "apt", "area", "floor", "price", "date", "type", "cancel",
                    "cancelDate", "firstSeen", "newHigh", "prevMax", "cid", "peak", "prevTop", "jr"],
        "rentMonths": rent_months,
        "trades": latest_rows,
    })

    # 5) 단지 상세 + 하락률 순위
    per_sgg = defaultdict(dict)
    ranking = []
    areas_of = defaultdict(list)
    for (base, a) in by_area:
        areas_of[base].append(a)
    for base, info in complexes.items():
        areas = {}
        for a in sorted(areas_of.get(base, [])):
            monthly = by_area[(base, a)]
            all_tr = [t for ym in monthly for t in monthly[ym]]
            peak = max(all_tr, key=lambda t: (t[0], t[1]))
            last = max(all_tr, key=lambda t: t[1])
            series = []
            for ym in sorted(monthly):
                ps = [t[0] for t in monthly[ym]]
                series.append([ym, med(ps), min(ps), max(ps), len(ps)])
            rs = [list(r) for r in rents.get((base, a), [])][-150:]
            areas[str(a)] = {"peak": [peak[0], peak[1]], "last": [last[0], last[1], last[2]],
                             "n": len(all_tr), "series": series, "jr": jr.get((base, a)), "rents": rs}
            rec = [t[0] for ym in monthly if ym in recent for t in monthly[ym]]
            if rec:
                rmed = med(rec)
                ranking.append([info["cid"], info["sgg"], info["apt"], info["dong"], a, peak[0], peak[1],
                                rmed, len(rec), last[0], last[1], round((rmed / peak[0] - 1) * 100, 1)])
        per_sgg[info["sgg"]][info["cid"]] = {
            "apt": info["apt"], "dong": info["dong"], "jibun": info["jibun"], "built": info["built"],
            "areas": areas, "trades": trades_by_base[base],
        }
    for obj in per_sgg.values():
        for c in obj.values():
            c["trades"].sort(key=lambda t: t[0], reverse=True)
    # 단지 위치·가까운 역·학교 (OpenStreetMap 이름 맞추기 + 학교알리미 좌표, 도보 시간은 어림값)
    if (store / "osm.json").exists() and (store / "schools.json").exists():
        import nearby
        osm = json.loads((store / "osm.json").read_text(encoding="utf-8"))
        sch = json.loads((store / "schools.json").read_text(encoding="utf-8"))["schools"]
        want = {cid: (sgg, c["apt"]) for sgg, obj in per_sgg.items() for cid, c in obj.items()}
        gpath = store / "geocode.json"  # 카카오 주소 검색으로 찾은 위치 (있으면 이름 맞추기보다 먼저)
        known = {k: v for k, v in json.loads(gpath.read_text(encoding="utf-8")).items() if v} if gpath.exists() else {}
        geo, matched = nearby.build(osm, sch, want, known)
        for sgg, obj in per_sgg.items():
            for cid, c in obj.items():
                if cid in geo:
                    c["geo"] = geo[cid]
        print(f"단지 위치 찾음: {matched}/{len(want)}곳 (주소 검색 {sum(1 for k in want if k in known)}곳 + OpenStreetMap 이름)")
        seen_st, st_rows = set(), []
        for nm, lat, lng, kind, _line in osm.get("stations", []):
            k = (nm, round(lat, 3), round(lng, 3))
            if k not in seen_st:
                seen_st.add(k)
                st_rows.append([nm, round(lat, 5), round(lng, 5), kind])
        dump(out / "stations.json", {"source": "© OpenStreetMap 기여자", "rows": st_rows})
    for sgg, obj in per_sgg.items():
        dump(out / "complex" / f"{sgg}.json", obj)
    ranking.sort(key=lambda x: x[11])
    dump(out / "ranking.json", {
        "columns": ["cid", "sgg", "apt", "dong", "area", "peak", "peakDate", "recentMedian", "recentN",
                    "lastPrice", "lastDate", "dropPct"],
        "rows": ranking,
    })
    idx = sorted(complexes.values(), key=lambda i: -i["n"])
    dump(out / "complexes.json", [[i["cid"], i["sgg"], i["apt"], i["dong"], i["built"], i["n"]] for i in idx])

    # 6) 지역 추이와 히트맵
    all_months_asc = sorted(months)
    regions_out = {}
    # 1년 변화: 최근 3개월 중위 평당가 vs 1년 전 같은 3개월
    rec_list = sorted(recent)
    ago_list = [f"{int(m[:4]) - 1}{m[4:]}" for m in rec_list]

    def pooled(mm, yms):
        xs = [v for ym in yms if ym in mm for v in mm[ym][1]]
        return statistics.median(xs) if len(xs) >= 10 else None

    # 거래량 변화: 이번 달은 신고가 덜 들어와서 빼고, 직전 3개월을 1년 전 같은 3개월과 비교
    full = months_back(4, today_d)[1:]
    full_ago = [f"{int(m[:4]) - 1}{m[4:]}" for m in full]

    for key, mm in reg_month.items():
        now_v, ago_v = pooled(mm, rec_list), pooled(mm, ago_list)
        n_now = sum(len(mm[ym][0]) for ym in full if ym in mm)
        n_ago = sum(len(mm[ym][0]) for ym in full_ago if ym in mm)
        vol = round((n_now / n_ago - 1) * 100, 1) if n_ago >= 10 else None
        yoy = round((now_v / ago_v - 1) * 100, 1) if now_v and ago_v else None
        regions_out[key] = {
            "name": REGIONS.get(key, key), "sido": sido_of(key) if key in REGIONS else key, "yoy": yoy, "vol": vol,
            "newPpy": [len(new_ppy[key]), med(new_ppy[key])] if new_ppy.get(key) else None, "volN": [n_now, n_ago],
            "m": [[ym, len(mm[ym][0]), med(mm[ym][0]), med(mm[ym][1])] if ym in mm else [ym, 0, None, None]
                  for ym in all_months_asc],
        }
    heat_out = {key: {b: [len(v[0]), med(v[0]), med(v[1])] for b, v in bs.items()} for key, bs in heat.items()}
    dump(out / "regions.json", {"months": all_months_asc, "buckets": ["전체"] + [b[0] for b in BUCKETS],
                                "regions": regions_out, "heat": heat_out,
                                "volMonths": [sorted(full), sorted(full_ago)], "idx": idx_out,
                                "win": bx.window_metrics(
                                    hist, pm_all, jr,
                                    lambda u: None if complexes[u[0]]["sgg"] in LEGACY else complexes[u[0]]["sgg"],
                                    today_d, lambda sgg: (sgg, sido_of(sgg), "수도권"), bucket_of)})
    build_apply(store, out, regions_out, today)
    if (store / "news.json").exists():
        news = json.loads((store / "news.json").read_text(encoding="utf-8"))
        news.pop("log", None)
        dump(out / "news.json", news)
    if (store / "history.json").exists():
        dump(out / "history.json", json.loads((store / "history.json").read_text(encoding="utf-8")))
    if (store / "supply.json").exists():
        dump(out / "supply.json", json.loads((store / "supply.json").read_text(encoding="utf-8")))
    if (store / "schools.json").exists():
        sc = json.loads((store / "schools.json").read_text(encoding="utf-8"))
        rows = []
        for x in sc["schools"]:
            tot, mi, mo = x.get("total") or x.get("students"), x.get("moveIn"), x.get("moveOut")
            net = round((mi - mo) / tot * 100, 1) if tot and mi is not None and mo is not None else None
            rows.append([x["code"], x["name"], x["level"], x["sgg"], x.get("addr", ""), x.get("lat"), x.get("lng"),
                         x.get("students"), x.get("perClass"), x.get("perTeacher"), mi, mo, net, x.get("found"),
                         x.get("coedu"), x.get("home", ""), x.get("year10")])
        dump(out / "schools.json", {"updatedAt": sc["updatedAt"], "columns": [
            "code", "name", "level", "sgg", "addr", "lat", "lng", "students", "perClass", "perTeacher",
            "moveIn", "moveOut", "net", "found", "coedu", "home", "year"], "rows": rows})
    print(f"집계 완료: 최근 거래 {len(latest_rows)}건, 단지 {len(complexes)}개, 순위 {len(ranking)}줄, "
          f"보관 {len(months)}개월")


if __name__ == "__main__":
    main()
