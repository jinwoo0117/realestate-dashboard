"""수도권 시군구 지도(SVG 경로) 만들기. 행정구역이 바뀔 때만 한 번 돌리면 된다.

경계 원자료: 통계청 SGIS 행정동 경계(공공누리 제1유형), vuski/admdongkor 가공본(CC BY 4.0)
https://github.com/vuski/admdongkor

사용법:
    pip install shapely
    python scripts/make_map.py HangJeongDong_ver20261001.geojson docs/map.json
"""

import json
import math
import sys
from collections import defaultdict

from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union

SIDO = {"11": "서울", "28": "인천", "41": "경기"}
WEST_LIMIT = 126.33  # 옹진군 먼 섬들은 지도를 너무 넓혀서 뺀다
WIDTH = 1000


def main(src, dst):
    gj = json.load(open(src, encoding="utf-8"))
    parts = defaultdict(list)
    names = {}
    for f in gj["features"]:
        p = f["properties"]
        if p["sido"] not in SIDO:
            continue
        parts[p["sgg"]].append(shape(f["geometry"]).buffer(0))
        names[p["sgg"]] = p["sggnm"]

    merged = {}
    for code, geoms in parts.items():
        g = unary_union(geoms)
        polys = [g] if isinstance(g, Polygon) else list(g.geoms)
        polys = [p for p in polys if p.centroid.x >= WEST_LIMIT and p.area > 4e-6]
        if polys:
            merged[code] = MultiPolygon(polys).simplify(0.0012, preserve_topology=True)

    minx = min(g.bounds[0] for g in merged.values())
    miny = min(g.bounds[1] for g in merged.values())
    maxx = max(g.bounds[2] for g in merged.values())
    maxy = max(g.bounds[3] for g in merged.values())
    kx = math.cos(math.radians((miny + maxy) / 2))
    scale = WIDTH / ((maxx - minx) * kx)
    height = round((maxy - miny) * scale)

    def xy(lon, lat):
        return (lon - minx) * kx * scale, (maxy - lat) * scale

    def path(geom):
        polys = [geom] if isinstance(geom, Polygon) else list(geom.geoms)
        out = []
        for poly in polys:
            for ring in [poly.exterior, *poly.interiors]:
                pts = [xy(*c) for c in ring.coords]
                out.append("M" + "L".join(f"{x:.1f},{y:.1f}" for x, y in pts) + "Z")
        return "".join(out)

    regions = {}
    for code, g in merged.items():
        biggest = max(([g] if isinstance(g, Polygon) else list(g.geoms)), key=lambda p: p.area)
        c = biggest.representative_point()
        cx, cy = xy(c.x, c.y)
        regions[code] = {"name": names[code], "d": path(g), "c": [round(cx), round(cy)]}

    outlines, boxes = {}, {}
    for sc, sname in SIDO.items():
        u = unary_union([g.buffer(0.001) for code, g in merged.items() if code.startswith(sc)]).buffer(-0.001)
        u = u.simplify(0.0015)
        outlines[sname] = path(u)
        bx = u.bounds
        x0, y1 = xy(bx[0], bx[1])
        x1, y0 = xy(bx[2], bx[3])
        boxes[sname] = [round(x0), round(y0), round(x1 - x0), round(y1 - y0)]

    json.dump({"w": WIDTH, "h": height, "regions": regions, "sido": outlines, "boxes": boxes,
               "credit": "경계: 통계청 SGIS(공공누리 제1유형), vuski/admdongkor(CC BY 4.0)"},
              open(dst, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"{len(regions)}개 시군구, {WIDTH}x{height}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
