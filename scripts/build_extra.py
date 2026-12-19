"""build.py가 쓰는 추가 집계: 전세가율, 직전 최고가, 기간별 지도 지표.

'단지·면적(unit)' = 같은 동·지번·단지명 + 전용면적 반올림(㎡). 매매와 전세를 이 단위로 짝지어요.
"""
import gzip
import json
import math
import statistics
from collections import defaultdict
from datetime import timedelta


def med(xs):
    return statistics.median(xs) if xs else None


def load_rents(store, since):
    """전세(월세 0) 거래만 unit별로 모아요: unit -> [(date, deposit, floor)]"""
    out = defaultdict(list)
    d = store / "rent"
    if not d.exists():
        return out, 0
    months = 0
    for p in sorted(d.glob("*.json.gz")):
        if p.name[:6] < since[:4] + since[5:7]:
            continue
        months += 1
        with gzip.open(p, "rt", encoding="utf-8") as f:
            data = json.load(f)
        c = {k: i for i, k in enumerate(data["columns"])}
        for r in data["rows"]:
            if r[c["rent"]]:
                continue
            base = f"{r[c['dong']]}|{r[c['jibun']]}|{r[c['apt']]}"
            out[(base, round(r[c["area"]]))].append((r[c["date"]], r[c["deposit"]], r[c["floor"]]))
    for v in out.values():
        v.sort()
    return out, months


def unit_history(by_area):
    """unit -> 날짜순 [(date, price)] (해제 제외)"""
    hist = {}
    for u, months in by_area.items():
        hist[u] = sorted((d, p) for ym in months for p, d, _ in months[ym])
    return hist


def prev_max_table(hist):
    """(unit, date, price) -> 그 거래 직전까지의 최고가 (없으면 None)"""
    out = {}
    for u, tr in hist.items():
        top = None
        for d, p in tr:
            out.setdefault((u, d, p), top)
            top = p if top is None else max(top, p)
    return out


def jeonse_ratio(hist, rents, since):
    """최근 6개월 전세 중위 보증금 / 매매 중위가 (unit별)"""
    out = {}
    for u, rs in rents.items():
        dep = [x[1] for x in rs if x[0] >= since]
        tr = [p for d, p in hist.get(u, []) if d >= since]
        if dep and tr:
            r = med(dep) / med(tr)
            if 0.1 < r < 1.5:
                out[u] = round(r * 100, 1)
    return out


def window_metrics(hist, prev_max, jr, sgg_of_unit, today, keys_of, bucket_of):
    """기간(30·90일)마다 지역·면적별 [가격 변화%, 비교쌍, 신고가 수, 이번 거래 수, 이전 거래 수, 전세가율%]"""
    res = {}
    t = today.strftime("%Y-%m-%d")
    for days in (30, 90):
        a = (today - timedelta(days=days)).strftime("%Y-%m-%d")
        b = (today - timedelta(days=2 * days)).strftime("%Y-%m-%d")
        acc = defaultdict(lambda: [[], 0, 0, 0, []])  # logratios, highs, n1, n0, jr
        for u, tr in hist.items():
            sgg = sgg_of_unit(u)
            if not sgg:
                continue
            w1 = [p for d, p in tr if a <= d < t]
            w0 = [p for d, p in tr if b <= d < a]
            highs = sum(1 for d, p in tr if a <= d < t and (prev_max.get((u, d, p)) or 1e18) < p)
            lr = math.log(med(w1) / med(w0)) if w1 and w0 else None
            for k in keys_of(sgg):
                for bk in (bucket_of(u[1]), "전체"):
                    x = acc[(k, bk)]
                    if lr is not None:
                        x[0].append(lr)
                    x[1] += highs
                    x[2] += len(w1)
                    x[3] += len(w0)
                    if u in jr and days == 90:
                        x[4].append(jr[u])
        out = defaultdict(dict)
        for (k, bk), (lrs, highs, n1, n0, jrs) in acc.items():
            chg = round((math.exp(statistics.median(lrs)) - 1) * 100, 1) if len(lrs) >= 5 else None
            out[bk][k] = [chg, len(lrs), highs, n1, n0, round(med(jrs), 1) if len(jrs) >= 5 else None]
        res[str(days)] = out
    # 전세가율은 90일 계산에서만 모았으니 30일 쪽에도 같은 값을 넣어요
    for bk, d in res["30"].items():
        for k, v in d.items():
            v[5] = res["90"].get(bk, {}).get(k, [None] * 6)[5]
    return res
