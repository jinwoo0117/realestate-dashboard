"""보관된 월별 원자료(STORE/archive)로 대시보드용 집계 파일을 만든다.

만드는 파일 (OUT 폴더):
  latest.json        최근 3개월 거래 목록과 요약 카드 숫자 (용량을 줄이려고 단지·면적 정보는 한 번만 적음)
  regions.json       시군구·시도별 월별 거래량과 중위 평당가, 면적대 히트맵
  ranking.json       단지·면적별 최고점 대비 최근 가격 (하락률 순위)
  complexes.json     단지 검색용 목록
  complex/SGG.json   시군구별 단지 상세 (면적별 월별 시세, 최근 거래)

시세 계산(지수·중위가·최고가·하락률)에는 해제된 거래, 직거래, 주변 거래와 동떨어진 거래를 넣지 않는다.
거래량과 거래 목록에는 직거래와 동떨어진 거래도 넣는다.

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
from collect import C, KST, is_market, last_trade_day, load_month, months_back, stored_months  # noqa: E402
import public_housing  # noqa: E402
from regions import LEGACY, all_regions, sido_of  # noqa: E402

PYEONG = 3.3058
BUCKETS = [("~60㎡", 0, 60), ("60~85㎡", 60, 85), ("85~135㎡", 85, 135), ("135㎡~", 135, 1e9)]
REGIONS = all_regions()
KINDS = ["중개거래", "직거래"]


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


def build_public(store, out, today):
    """공공주택 공고: LH와 마이홈에 겹친 공고를 합치고 지역 코드를 붙인다."""
    p = store / "public.json"
    if not p.exists():
        dump(out / "public.json", {"today": today, "sources": {}, "notices": [], "news": []})
        return
    src = json.loads(p.read_text(encoding="utf-8"))
    get = lambda k: src.get(k) or {"status": None, "updatedAt": None, "items": []}  # noqa: E731
    rows = public_housing.merge(get("lh")["items"], get("myhome")["items"])
    for n in rows:
        found = {match_sgg(h.get("addr"), s) for h in n["homes"] for s in ("서울", "경기", "인천") if s in (h.get("addr") or "")[:4]}
        n["sggs"] = sorted(found - {None})
    dump(out / "public.json", {"today": today, "notices": rows, "news": public_housing.group_news(get("news")["items"]),
                               "sources": {k: {"status": get(k)["status"], "updatedAt": get(k)["updatedAt"]} for k in ("lh", "myhome", "news")}})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    ap.add_argument("--out", default="site/data")
    ap.add_argument("--recent", type=int, default=3)
    ap.add_argument("--today", help="기준일 YYYY-MM-DD (테스트용)")
    args = ap.parse_args()

    store, out = Path(args.store), Path(args.out)
    meta_path = store / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    today = args.today or datetime.now(KST).strftime("%Y-%m-%d")
    today_d = datetime.strptime(today, "%Y-%m-%d")
    trade_day = last_trade_day(store, meta) or today  # 실거래를 끝까지 받은 마지막 날
    updated = meta.get("updatedAt") if "tradeDay" in meta else trade_day
    prev_day = meta.get("prevTradeDay") or (datetime.strptime(trade_day, "%Y-%m-%d") - timedelta(days=1)).strftime("%Y-%m-%d")
    months = stored_months(store)  # 최신 달부터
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
    volume = defaultdict(lambda: defaultdict(int))  # region -> ym -> 거래량 (직거래 포함, 해제 제외)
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
                                             r[C["type"]], cancel, 0])
            if cancel:
                continue
            info["n"] += 1
            if sgg not in LEGACY:
                for key in (sgg, sido_of(sgg), "수도권"):
                    volume[key][ym] += 1
            if not is_market(r):
                continue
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

    # 3-1) 주변 거래와 동떨어진 거래는 시세 계산에서 빼고, 최근 거래마다 최고가를 붙인다
    odd = bx.odd_trades(bx.unit_history(by_area))
    for u, d, p in odd:
        ms = by_area[u]
        ym = d[:4] + d[5:7]
        ms[ym] = [t for t in ms[ym] if (t[1], t[0]) != (d, p)]
        if not ms[ym]:
            del ms[ym]
    for base, tr in trades_by_base.items():
        for t in tr:
            if t[5] != "직거래" and ((base, round(t[1])), t[0], t[3]) in odd:
                t[7] = 1
    peaks = {k: max(p for ym in v for p, _, _ in v[ym]) for k, v in by_area.items()}
    hist = bx.unit_history(by_area)
    pm_all = bx.prev_max_table(hist)
    since6 = (today_d - timedelta(days=183)).strftime("%Y-%m-%d")
    rents, rent_months = bx.load_rents(store, (today_d - timedelta(days=1100)).strftime("%Y-%m-%d"))
    jr = bx.jeonse_ratio(hist, rents, since6)
    for x in latest_rows:
        u = x[14]
        x[14] = peaks.get(u)
        # 보관 기간 안에서 이 거래 직전까지의 최고가
        x.append(pm_all[(u, x[6], x[5])] if (u, x[6], x[5]) in pm_all else bx.top_before(hist.get(u, []), x[6]))
        x.append(jr.get(u))                    # 같은 단지·면적 최근 6개월 전세가율
        x.append(1 if x[7] != "직거래" and (u, x[6], x[5]) in odd else 0)
        if x[17]:
            x[11] = 0  # 동떨어진 거래는 신고가로 치지 않는다

    # 3-2) 실거래 기반 가격지수 (첫 달 = 100). 같은 단지·면적끼리만 비교한 통계값이며 공식 지수가 아님.
    unit_key = defaultdict(list)
    for (base, a), v in by_area.items():
        sgg = complexes[base]["sgg"]
        if sgg in LEGACY:
            continue
        meds = {ym: statistics.median([t[0] for t in v[ym]]) for ym in v}
        for key in (sgg, sido_of(sgg), "수도권"):
            unit_key[key].append(meds)
    asc = sorted(months)
    idx_out = {}
    for key, units in unit_key.items():
        series = bx.price_index(units, asc, 8 if key in REGIONS else 20)
        if series:
            idx_out[key] = series

    # 4) latest.json
    week_ago = (today_d - timedelta(days=7)).strftime("%Y-%m-%d")
    cancel_since = (today_d - timedelta(days=7)).strftime("%y.%m.%d")
    latest_rows.sort(key=lambda x: (x[6], x[10] or ""), reverse=True)
    live = [x for x in latest_rows if not x[8]]
    summary = {
        "newToday": sum(1 for x in live if (x[10] or "") > prev_day),
        "newHighToday": sum(1 for x in live if x[11] and (x[10] or "") > prev_day),
        "cancelled": sum(1 for x in latest_rows if x[8] and (x[9] or "") >= cancel_since),
        "last7days": sum(1 for x in live if x[6] >= week_ago),
        "total": len(live),
        "dropToday": sum(1 for x in live if (x[10] or "") > prev_day and x[12] and x[5] < x[12]),
    }
    # 단지(cx)와 단지·면적(units)은 한 번만 적고 거래에는 번호만 넣는다 (화면에서 다시 풀어 쓴다: app.js unpackLatest)
    cx_no, unit_no, cx, units_out, trades = {}, {}, [], [], []
    for (sgg, dong, apt, area, floor, price, day, kind, cancel, cday, seen, high, pmax, cid, peak, ptop, ratio, is_odd) in latest_rows:
        if cid not in cx_no:
            cx_no[cid] = len(cx)
            cx.append([cid, sgg, dong, apt])
        u = (cid, area)
        if u not in unit_no:
            unit_no[u] = len(units_out)
            units_out.append([cx_no[cid], area, peak, ratio])
        trades.append([unit_no[u], floor, price, day, KINDS.index(kind) if kind in KINDS else 0, cancel, cday or 0,
                       seen or 0, high, pmax or 0, ptop or 0, is_odd])
    dump(out / "latest.json", {
        "generatedAt": updated, "today": today, "tradeDay": trade_day, "newSince": prev_day,
        "checkedAt": meta.get("checkedAt"), "tradesOk": meta.get("ok", trade_day == today),
        "tracking": any(x[10] for x in latest_rows),
        "months": sorted(recent), "summary": summary,
        "historyMonths": len(months), "historyFrom": min(months), "missingMonths": meta.get("missing", []),
        "source": "국토교통부 아파트 매매 실거래가 상세 자료 (공공데이터포털)",
        "regionNames": {k: v for k, v in REGIONS.items()}, "rentMonths": rent_months,
        "kinds": KINDS, "cxColumns": ["cid", "sgg", "dong", "apt"], "cx": cx,
        "unitColumns": ["cx", "area", "peak", "jr"], "units": units_out,
        "columns": ["unit", "floor", "price", "date", "type", "cancel", "cancelDate", "firstSeen", "newHigh",
                    "prevMax", "prevTop", "odd"],
        "trades": trades,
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
    # 1년 변화: 위에서 만든 가격지수의 최근 3개월 vs 1년 전 같은 3개월
    # (중위 평당가끼리 비교하면 비싼 집이 덜 팔린 것만으로도 '하락'으로 보여서 쓰지 않는다)
    rec_list = sorted(recent)
    ago_list = [f"{int(m[:4]) - 1}{m[4:]}" for m in rec_list]

    # 거래량 변화: 이번 달은 신고가 덜 들어와서 빼고, 직전 3개월을 1년 전 같은 3개월과 비교
    full = months_back(4, today_d)[1:]
    full_ago = [f"{int(m[:4]) - 1}{m[4:]}" for m in full]

    for key, vm in volume.items():
        mm = reg_month[key]
        n_now, n_ago = sum(vm[ym] for ym in full), sum(vm[ym] for ym in full_ago)
        vol = round((n_now / n_ago - 1) * 100, 1) if n_ago >= 10 else None
        yoy = bx.index_change(idx_out.get(key, []), rec_list, ago_list)
        regions_out[key] = {
            "name": REGIONS.get(key, key), "sido": sido_of(key) if key in REGIONS else key, "yoy": yoy, "vol": vol,
            "newPpy": [len(new_ppy[key]), med(new_ppy[key])] if new_ppy.get(key) else None, "volN": [n_now, n_ago],
            "m": [[ym, vm[ym], med(mm[ym][0]), med(mm[ym][1])] if ym in mm else [ym, vm[ym], None, None]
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
    build_public(store, out, today)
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
