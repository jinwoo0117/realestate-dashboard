"""단지 위치 찾기(OSM 이름 맞추기) + 가까운 역·학교까지 거리와 도보 어림 시간.

도보 시간 = 직선거리 × 1.3(길이 구불구불한 것 보정) ÷ 분속 67m(시속 4km). 실제 길찾기가 아니라 어림값이에요.
"""
import math, re
from collections import defaultdict

DETOUR, SPEED = 1.3, 67.0


def walk_min(m):
    return max(1, round(m * DETOUR / SPEED))


def dist(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371000 * 2 * math.asin(math.sqrt(h))


def norm(name):
    s = re.sub(r"\s+", "", name or "")
    s = re.sub(r"[()\[\]·,.\-_]", "", s)
    s = re.sub(r"(아파트|APT|apt)", "", s)
    return s


def norm_bld(name):  # 건물 이름 '○○아파트 101동' → '○○'
    return re.sub(r"(제)?\d+동$", "", norm(name))


def fam(code):
    code = str(code)
    if code.startswith("41"):
        return code[:4]
    if code.startswith("28"):
        return "28"
    return code[:5]


class Grid:
    """가까운 점 찾기용 격자 (약 1km 칸)."""
    def __init__(self, pts, cell=0.01):
        self.cell, self.g = cell, defaultdict(list)
        for p in pts:
            self.g[(int(p[0] / cell), int(p[1] / cell))].append(p)

    def near(self, lat, lng, r=2):
        cy, cx = int(lat / self.cell), int(lng / self.cell)
        for dy in range(-r, r + 1):
            for dx in range(-r, r + 1):
                yield from self.g.get((cy + dy, cx + dx), [])


def build(osm, schools, complexes, known=None):
    """complexes: {cid: (sgg, apt)} → {cid: geo dict}. known: {cid: [lat, lng, ...]} 주소로 찾은 위치(우선 사용)"""
    known = known or {}
    sch = [(s["lat"], s["lng"], s["level"], s["name"], s["sgg"]) for s in schools if s.get("lat") and s.get("lng")]
    sgrid = Grid(sch, 0.02)

    def area_of(lat, lng):  # 가까운 학교 4곳의 시군구 = 그 점이 있을 만한 시군구 (경계 근처는 여러 곳)
        near = sorted(sgrid.near(lat, lng, 2), key=lambda s: dist((lat, lng), s))[:4]
        return {fam(s[4]) for s in near if dist((lat, lng), s) <= 4000}

    by_fam = defaultdict(lambda: defaultdict(list))  # 시군구 묶음 → 이름 → 점들
    for nm, lat, lng, is_area in osm.get("apts", []):
        for f in area_of(lat, lng):
            for key in {norm(nm), norm_bld(nm)}:
                if len(key) >= 2:
                    by_fam[f][key].append((lat, lng, is_area, nm))
    grams = {}

    def bg(k):
        if k not in grams:
            grams[k] = {k[i:i + 2] for i in range(len(k) - 1)}
        return grams[k]

    digits = lambda k: re.findall(r"\d+", k)  # noqa: E731

    stations = [(s[1], s[2], s[0], s[3]) for s in osm.get("stations", [])]
    stgrid = Grid(stations, 0.02)
    out, matched = {}, 0
    for cid, (sgg, apt) in complexes.items():
        key = norm(apt)
        kn = known.get(cid)
        if kn:
            lat, lng = kn[0], kn[1]
        elif len(key) < 2:
            continue
        else:
            lat = None
        names = by_fam.get(fam(sgg), {}) if lat is None else {}
        cands = list(names.get(key, [])) if lat is None else []
        if not cands and len(key) >= 3:
            hits = [k for k in names if len(k) >= 3 and (key in k or k in key) and digits(k) == digits(key)]
            if len(hits) <= 3:
                cands = [p for k in hits for p in names[k]]
        if not cands and 2 <= len(key) <= 3:  # '은마' ↔ '한보은마'처럼 짧은 이름은 끝이 같고 하나뿐일 때만
            hits = [k for k in names if k.endswith(key) and digits(k) == digits(key)]
            if len(hits) == 1:
                cands = list(names[hits[0]])
        if not cands and len(key) >= 4:  # 글자 두 개씩 겹치는 정도로 비슷한 이름 (단지 번호는 같아야)
            kb, dk, best = bg(key), digits(key), (0, None)
            for k in names:
                if digits(k) != dk:
                    continue
                o = bg(k)
                sc = 2 * len(kb & o) / (len(kb) + len(o) or 1)
                if sc > best[0]:
                    best = (sc, k)
            if best[0] >= 0.72:
                cands = list(names[best[1]])
        if lat is None:
            if not cands:
                continue
            areas = [p for p in cands if p[2]] or cands
            lat = sum(p[0] for p in areas) / len(areas)
            lng = sum(p[1] for p in areas) / len(areas)
            if max(dist((lat, lng), p) for p in areas) > 1200:  # 같은 이름이 멀리 떨어져 여러 곳 → 어느 건지 모름
                continue
        matched += 1
        here = (lat, lng)
        st = sorted(((dist(here, s), s) for s in stgrid.near(lat, lng, 1)), key=lambda x: x[0])
        seen, near_st = set(), []
        for d, s in st:
            nm = re.sub(r"역$", "", s[2]) + "역"
            if nm in seen or d > 2500:
                continue
            seen.add(nm)
            near_st.append([nm, round(d), walk_min(d), s[3], round(s[0], 5), round(s[1], 5)])
            if len(near_st) == 3:
                break
        near_sc = {}
        for d, s in sorted(((dist(here, s), s) for s in sgrid.near(lat, lng, 1)), key=lambda x: x[0]):
            if s[2] not in near_sc and d <= 3000:
                near_sc[s[2]] = [s[3], round(d), walk_min(d), round(s[0], 5), round(s[1], 5)]
        out[cid] = {"ll": [round(lat, 5), round(lng, 5)], "st": near_st, "sc": near_sc}
    return out, matched
