"""build.py가 쓰는 추가 집계: 전세가율, 직전 최고가, 기간별 지도 지표.

'단지·면적(unit)' = 같은 동·지번·단지명 + 전용면적 반올림(㎡). 매매와 전세를 이 단위로 짝지어요.
"""
import bisect
import gzip
import json
import math
import statistics
from collections import defaultdict
from datetime import date, timedelta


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


def odd_trades(hist, days=365, low=0.7, high=1.6, peers=3):
    """같은 단지·면적의 앞뒤 1년 거래(3건 이상) 중위가와 동떨어진 거래를 골라낸다: {(unit, date, price)}

    증여성 거래, 금액을 잘못 적은 신고 등이 섞여 최고가·하락률을 흔드는 걸 막으려는 것. 목록에는 그대로 보여 준다.
    """
    out = set()
    for u, tr in hist.items():
        if len(tr) <= peers:
            continue
        prices = [p for _, p in tr]
        if max(prices) < min(prices) * min(high, 1 / low):
            continue  # 가장 비싼 것과 싼 것이 이만큼도 차이 안 나면 볼 필요가 없다
        nums = [date.fromisoformat(d).toordinal() for d, _ in tr]
        for i, (d, p) in enumerate(tr):
            lo, hi = bisect.bisect_left(nums, nums[i] - days), bisect.bisect_right(nums, nums[i] + days)
            near = prices[lo:i] + prices[i + 1:hi]
            if len(near) >= peers and not low <= p / med(near) <= high:
                out.add((u, d, p))
    return out


def price_index(units, months, need):
    """같은 단지·면적끼리만 비교한 가격지수. 돌려주는 값: [[ym, 지수(첫 달 = 100), 그 달에 비교한 단지·면적 수]]

    log(가격) = 단지·면적의 고유 수준 + 그 달의 시세, 로 보고 두 값을 번갈아 맞춘다(고정효과 모형).
    직전 달하고만 비교해 이어 붙이면 작은 치우침이 달마다 쌓여 몇 년 뒤 크게 어긋나서 이 방법을 쓴다.
    units: 단지·면적마다 {ym: 그 달 중위가}
    """
    obs = [(i, ym, math.log(p)) for i, u in enumerate(units) if len(u) > 1 for ym, p in u.items()]
    level = {}
    for step in range(2):
        while True:  # 비교할 단지가 적은 달과, 한 달에만 남은 단지는 뺀다
            n_month, n_unit = defaultdict(int), defaultdict(int)
            for i, ym, _ in obs:
                n_month[ym] += 1
                n_unit[i] += 1
            keep = [o for o in obs if n_month[o[1]] >= need and n_unit[o[0]] > 1]
            if len(keep) == len(obs):
                break
            obs = keep
        if len(n_month) < 6:
            return []
        level = {ym: level.get(ym, 0.0) for ym in n_month}
        for _ in range(60):
            own, tot = defaultdict(float), defaultdict(float)
            for i, ym, y in obs:
                own[i] += y - level[ym]
            for i in own:
                own[i] /= n_unit[i]
            for i, ym, y in obs:
                tot[ym] += y - own[i]
            new = {ym: tot[ym] / n_month[ym] for ym in n_month}
            moved = max(abs(new[ym] - level[ym]) for ym in new)
            level = new
            if moved < 1e-5:
                break
        if step == 0:  # 크게 벗어난 거래(25% 넘게)를 빼고 한 번 더 맞춘다
            obs = [o for o in obs if abs(o[2] - own[o[0]] - level[o[1]]) < 0.25]
    order = [ym for ym in months if ym in level]
    first = level[order[0]]
    return [[ym, round(math.exp(level[ym] - first) * 100, 2), n_month[ym]] for ym in order]


def index_change(series, now, ago):
    """지수로 본 1년 변화(%): 최근 석 달 평균과 1년 전 같은 석 달 평균을 비교한다."""
    lv = {ym: math.log(v) for ym, v, _ in series}
    a, b = [lv[ym] for ym in now if ym in lv], [lv[ym] for ym in ago if ym in lv]
    if len(a) < 2 or len(b) < 2:
        return None
    return round((math.exp(sum(a) / len(a) - sum(b) / len(b)) - 1) * 100, 1)


def top_before(tr, day):
    """날짜순 거래 목록에서 그날보다 앞선 거래의 최고가"""
    k = bisect.bisect_left(tr, (day, 0))
    return max((p for _, p in tr[:k]), default=None)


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
