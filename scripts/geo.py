"""단지·역 위치 (OpenStreetMap, 키 없음) → store/osm.json

- 역: railway=station (지하철·전철·경전철·일반철도)
- 아파트: 이름이 있는 landuse=residential 구역과 building=apartments 건물의 가운데 점
OpenStreetMap 기여자들이 만든 자료(ODbL)라 빠진 단지가 있을 수 있어요. 30일마다 새로 받아요.
"""
import argparse, json, time, urllib.parse, urllib.request
from datetime import datetime, timedelta
from pathlib import Path

BBOX = "36.85,125.95,38.35,127.95"  # 수도권 (남,서,북,동)
ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter",
             "https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]

# Actions 러너에 IPv6 길이 없어서 'Network is unreachable'이 나는 경우가 있어 IPv4만 씀
import socket
_gai = socket.getaddrinfo
socket.getaddrinfo = lambda host, *a, **k: [x for x in _gai(host, *a, **k) if x[0] == socket.AF_INET] or _gai(host, *a, **k)
Q_STATION = f'[out:json][timeout:300];(node["railway"="station"]({BBOX});way["railway"="station"]({BBOX}););out center tags;'
Q_APT = (f'[out:json][timeout:600];(way["landuse"="residential"]["name"]({BBOX});relation["landuse"="residential"]["name"]({BBOX});'
         f'way["building"="apartments"]["name"]({BBOX}););out center tags;')


def overpass(q):
    last = None
    for url in ENDPOINTS:
        for i in range(2):
            try:
                req = urllib.request.Request(url, data=urllib.parse.urlencode({"data": q}).encode(),
                                             headers={"User-Agent": "realestate-dashboard (GitHub Actions)"})
                with urllib.request.urlopen(req, timeout=700) as r:
                    body = r.read().decode("utf-8", "replace")
                try:
                    return json.loads(body)["elements"]
                except ValueError:
                    raise RuntimeError("JSON 아님: " + body[:200].replace("\n", " "))
            except Exception as e:  # noqa: BLE001
                last = e
                print(f"  overpass {url} 실패: {e}", flush=True)
                time.sleep(20)
    raise last


def pt(e):
    if "lat" in e:
        return round(e["lat"], 6), round(e["lon"], 6)
    c = e.get("center")
    return (round(c["lat"], 6), round(c["lon"], 6)) if c else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    ap.add_argument("--days", type=int, default=30)
    args = ap.parse_args()
    path = Path(args.store) / "osm.json"
    if path.exists():
        old = json.loads(path.read_text(encoding="utf-8"))
        if datetime.now() - datetime.fromisoformat(old["updatedAt"]) < timedelta(days=args.days):
            print(f"위치 자료는 {old['updatedAt']}에 받아서 건너뛰어요")
            return
    t0 = time.time()
    st = []
    for e in overpass(Q_STATION):
        p, tg = pt(e), e.get("tags", {})
        nm = tg.get("name:ko") or tg.get("name")
        if not p or not nm or tg.get("disused") or tg.get("construction"):
            continue
        kind = tg.get("station") or ("subway" if tg.get("subway") == "yes" else "train")
        st.append([nm, p[0], p[1], kind, tg.get("line") or tg.get("operator") or ""])
    print(f"역 {len(st)}곳 ({time.time() - t0:.0f}초)", flush=True)
    apts = []
    for e in overpass(Q_APT):
        p, tg = pt(e), e.get("tags", {})
        nm = tg.get("name:ko") or tg.get("name")
        if p and nm:
            apts.append([nm, p[0], p[1], 1 if tg.get("landuse") else 0])
    print(f"아파트 이름 위치 {len(apts)}개 ({time.time() - t0:.0f}초)")
    if len(st) < 300 or len(apts) < 3000:
        print("받은 자료가 너무 적어 저장하지 않아요")
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"updatedAt": datetime.now().isoformat(timespec="seconds"), "stations": st, "apts": apts},
                               ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    main()
