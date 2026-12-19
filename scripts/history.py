"""긴 집값 역사 (한국은행 ECOS) → store/history.json

- KB 주택매매가격지수 (ECOS 901Y062): 서울 아파트(P63ACA), 전국 아파트(P63AC), 1986년 1월부터 월별
- 기준금리 (ECOS 722Y001 / 0101000): 1999년 5월부터 월별
- 소비자물가지수 (ECOS 901Y009 / 0): 물가 반영 집값 계산용

'정권별 집값' 화면에 써요. 모두 '통계값'(지수)이고 실거래 한 건 한 건이 아니에요.
ECOS_KEY가 없으면 체험용 키(sample, 한 번에 10줄)로 10달씩 나눠 받아요.
처음 한 번만 전체를 받고, 그다음부터는 최근 1년만 다시 받아 덧붙여요.
"""
import argparse, datetime as dt, json, os, time, urllib.request
from pathlib import Path

SERIES = [  # (id, 이름, 통계표, 항목, 시작월)
    ("seoulApt", "서울 아파트 매매가격지수(KB)", "901Y062", "P63ACA", "198601"),
    ("korApt", "전국 아파트 매매가격지수(KB)", "901Y062", "P63AC", "198601"),
    ("rate", "한국은행 기준금리", "722Y001", "0101000", "199905"),
    ("cpi", "소비자물가지수(2020=100)", "901Y009", "0", "198601"),
]


def months(start, end):
    y, m = int(start[:4]), int(start[4:])
    out = []
    while f"{y}{m:02d}" <= end:
        out.append(f"{y}{m:02d}")
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out


def get(url):
    for i in range(3):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(2 + i * 3)
    raise err


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    a = ap.parse_args()
    path = Path(a.store) / "history.json"
    old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"series": {}}
    key = os.environ.get("ECOS_KEY", "").strip()
    sample = not key
    key = key or "sample"
    step = 10 if sample else 1000
    today = dt.date.today()
    end = f"{today.year}{today.month:02d}"
    for sid, name, table, item, start in SERIES:
        prev = old["series"].get(sid, {})
        pts = dict(prev.get("points", []))
        if pts:  # 이미 있으면 최근 1년만 다시
            last = max(pts)
            start = max(start, f"{int(last[:4]) - 1}{last[4:]}")
        ms = months(start, end)
        got, err, t0 = 0, None, time.time()
        for i in range(0, len(ms), step):
            part = ms[i:i + step]
            url = (f"https://ecos.bok.or.kr/api/StatisticSearch/{key}/json/kr/1/{step}/"
                   f"{table}/M/{part[0]}/{part[-1]}/{item}")
            try:
                d = get(url)
            except Exception as e:  # noqa: BLE001
                err = str(e)
                continue
            rows = (d.get("StatisticSearch") or {}).get("row") or []
            if not rows and "RESULT" in d and "200" not in str(d["RESULT"].get("CODE", "")):
                err = json.dumps(d, ensure_ascii=False)[:150]
            for r in rows:
                if r.get("DATA_VALUE") not in (None, ""):
                    pts[r["TIME"]] = float(r["DATA_VALUE"])
                    got += 1
        if not pts:
            print(f"{name}: 실패 {err}")
            continue
        s = sorted(pts.items())
        old["series"][sid] = {"name": name, "table": table, "item": item, "points": [list(p) for p in s]}
        print(f"{name}: 이번에 {got}줄, 전체 {len(s)}개 ({s[0][0]}~{s[-1][0]} {s[-1][1]}), {time.time() - t0:.0f}초"
              + (f" / 오류 {err}" if err else ""), flush=True)
    old["updatedAt"] = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).isoformat(timespec="minutes")
    old["source"] = "한국은행 경제통계시스템(ECOS): KB국민은행 주택가격동향(901Y062), 기준금리(722Y001), 소비자물가지수(901Y009)"
    path.write_text(json.dumps(old, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
