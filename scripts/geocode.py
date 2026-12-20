"""단지 위치를 주소로 찾기 (카카오 로컬 API) → store/geocode.json

OpenStreetMap 이름 맞추기로 못 찾은 단지를 '시군구 + 동 + 지번' 주소로 찾아요.
키: GitHub Secret KAKAO_REST_KEY (카카오 디벨로퍼스 REST API 키). 키가 없으면 조용히 건너뛰어요.
한 번 찾은 단지는 저장해 두고 다시 묻지 않아요. 한 번 실행에 최대 --limit 곳.
"""
import argparse, json, os, socket, subprocess, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path
sys.path.insert(0, os.path.dirname(__file__))
from regions import all_regions

# Actions 러너는 IPv6 길이 막혀 시간 초과가 나는 경우가 있어 IPv4만 씀 (geo.py와 같은 방법)
_gai = socket.getaddrinfo
socket.getaddrinfo = lambda host, *a, **k: [x for x in _gai(host, *a, **k) if x[0] == socket.AF_INET] or _gai(host, *a, **k)

KEY = os.environ.get("KAKAO_REST_KEY", "").strip()
SIDO = {"11": "서울특별시", "28": "인천광역시", "41": "경기도"}
BOX = (36.8, 38.4, 125.9, 127.95)  # 수도권 대략 범위 (이 밖이면 잘못 찾은 것)


def kakao(kind, query):
    """카카오 로컬 검색. 파이썬 urllib으로는 카카오 쪽에서 응답이 안 와서(시간 초과) curl로 불러요.
    키는 명령줄에 안 보이게 표준입력(--config -)으로 넘겨요."""
    url = f"https://dapi.kakao.com/v2/local/search/{kind}.json?" + urllib.parse.urlencode({"query": query, "size": 3})
    cfg = f'header = "Authorization: KakaoAK {KEY}"\n'
    r = subprocess.run(["curl", "-4", "-sS", "-m", "20", "--config", "-", "-w", "\n%{http_code}", url],
                       input=cfg, capture_output=True, text=True)
    if r.returncode != 0:
        raise OSError(f"curl {r.returncode}: {r.stderr.strip()[:120]}")
    body, _, code = r.stdout.rpartition("\n")
    if code != "200":
        raise urllib.error.HTTPError(url, int(code or 0), body[:200], None, None)
    return json.loads(body).get("documents", [])


def ok(lat, lng):
    return BOX[0] <= lat <= BOX[1] and BOX[2] <= lng <= BOX[3]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    ap.add_argument("--site", default="site/data")
    ap.add_argument("--limit", type=int, default=8000)
    a = ap.parse_args()
    if not KEY:
        print("KAKAO_REST_KEY가 없어 건너뛰어요")
        return
    path = Path(a.store) / "geocode.json"
    cache = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    cache = {k: v for k, v in cache.items() if v is not None}  # 예전 '못 찾음'(오류 섞였을 수 있음)은 다시 시도
    try:  # 먼저 한 번 시험: 키·카카오맵 설정 문제면 바로 알려 주고 멈춤
        kakao("address", "서울특별시 중구 세종대로 110")
        print("카카오 연결 확인 OK")
    except urllib.error.HTTPError as e:
        print(f"카카오가 거절했어요 (HTTP {e.code}): {e.msg}")
        print("401이면 키가 틀림, 403이면 카카오맵 사용 설정(ON)이 꺼져 있을 가능성이 커요")
        sys.exit(1)
    names = all_regions()
    todo = []
    for f in sorted((Path(a.site) / "complex").glob("*.json")):
        sgg = f.stem
        for cid, c in json.loads(f.read_text(encoding="utf-8")).items():
            if cid in cache or c.get("geo"):
                continue
            todo.append((cid, sgg, c))
    print(f"주소로 찾을 단지 {len(todo)}곳 (이번에 최대 {a.limit}곳), 저장된 곳 {len(cache)}")
    found = miss = err = 0
    t0 = time.time()
    for cid, sgg, c in todo[:a.limit]:
        sgg_name = names.get(sgg, "")
        city = sgg_name.split(" ")[0] if " " in sgg_name else sgg_name
        tries = [("address", f"{SIDO.get(sgg[:2], '')} {sgg_name} {c.get('dong', '')} {c.get('jibun', '')}"),
                 ("address", f"{SIDO.get(sgg[:2], '')} {city} {c.get('dong', '')} {c.get('jibun', '')}"),  # 새로 생긴 구 이름을 모를 때
                 ("keyword", f"{city} {c.get('dong', '')} {c['apt']} 아파트")]
        hit, had_err = None, False
        for kind, q in tries:
            if kind == "address" and not c.get("jibun"):
                continue
            try:
                docs = kakao(kind, " ".join(q.split()))
            except Exception as e:  # noqa: BLE001
                had_err = True
                err += 1
                if err >= 20:
                    print(f"카카오 연결 오류가 계속돼 멈춰요: {e}")
                    break
                time.sleep(1)
                continue
            for d in docs:
                lat, lng = float(d["y"]), float(d["x"])
                if ok(lat, lng) and (kind == "address" or c.get("dong", "") in d.get("address_name", "")):
                    hit = [round(lat, 6), round(lng, 6), kind[0]]
                    break
            if hit:
                break
        if err >= 20:
            break
        if hit:
            cache[cid] = hit
            found += 1
        elif not had_err:
            cache[cid] = 0  # 못 찾음도 기억 (다음엔 건너뛰기). 오류였으면 다음에 다시
            miss += 1
        time.sleep(0.03)
    path.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
    print(f"찾음 {found}, 못 찾음 {miss}, 오류 {err}, {time.time() - t0:.0f}초 · 저장 {sum(1 for v in cache.values() if v)}곳")
    # 새로 찾은 게 있으면 화면용 집계를 다시 만들어야 해요 (워크플로가 이 표시를 봐요)
    if found:
        Path(a.store, ".geocode_new").write_text(str(found))


if __name__ == "__main__":
    main()
