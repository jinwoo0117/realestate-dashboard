"""3단계: 뉴스·정책 브리핑 수집.

- 정부 발표: 정책브리핑(korea.kr) 부처별 보도자료 RSS (국토교통부·금융위원회·기획재정부)
- 언론 기사: Google 뉴스 RSS 검색 (제목·언론사·링크만 보관, 본문은 가져오지 않음)
- 금리 지표: 한국은행 ECOS Open API (기준금리, 주택담보대출 금리)

결과는 store/news.json 하나에 모아 두고, 최근 30일치만 유지해요.
"""
import argparse
import html
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

KST = timezone(timedelta(hours=9))
UA = {"User-Agent": "Mozilla/5.0 (realestate-dashboard; GitHub Actions)"}
KEEP_DAYS = 30

# 정부 보도자료 RSS. 국토부 것은 모두, 금융위·기재부 것은 부동산·대출 관련만 남겨요.
# (이름, 시도할 주소들) — 앞에서부터 처음 되는 주소 하나만 써요. 모두 부동산·대출 관련 제목만 남겨요.
GOV_FEEDS = [
    ("국토교통부", ["https://www.molit.go.kr/dev/board/board_rss.jsp?rss_id=NEWS",
                "http://www.molit.go.kr/dev/board/board_rss.jsp?rss_id=NEWS"]),
]
# 부처 사이트 RSS가 막힐 때를 대비해, 정책브리핑(korea.kr)에 올라온 보도자료를 뉴스 검색으로도 찾아요.
GOV_SEARCH = [("국토교통부", "국토교통부 site:korea.kr"), ("금융위원회", "금융위원회 대출 site:korea.kr"),
              ("기획재정부", "기획재정부 부동산 site:korea.kr")]
NEWS_QUERIES = ["수도권 아파트", "부동산 대책", "주택담보대출", "아파트 청약", "전세 시장", "재건축 재개발"]

RELEVANT = re.compile(r"주택|부동산|아파트|대출|가계부채|DSR|LTV|전세|월세|임대|청약|분양|공급|재건축|재개발|정비사업|"
                      r"신도시|택지|공공주택|주거|집값|보유세|종부세|양도세|취득세|PF")
# 정부 발표는 대출 일반(소상공인 등)이 많아서 집과 직접 관련된 말만 남겨요
GOV_RELEVANT = re.compile(r"주택|부동산|아파트|가계대출|가계부채|주담대|전세|월세|임대|청약|신도시|택지|주거|재건축|재개발|정비사업|공시가격|집값|내 집")
# 해외 부동산·연예 기사는 빼요
EXCLUDE = re.compile(r"호주|미국|중국|일본|캐나다|영국|뉴질랜드|베트남|두바이|싱가포르|홍콩|뉴욕|연예|배우|가수|아이돌|방송인|子|\(.동치미.\)")
EXCLUDE_SRC = re.compile(r"스포츠|TV리포트|엔터|연예|톱뉴스|스타|OSEN|마이데일리|텐아시아")
CATEGORIES = [  # 위에서부터 먼저 맞는 것 하나
    ("loan", "대출·금리", r"대출|금리|DSR|LTV|가계부채|주담대|스트레스|은행"),
    ("supply", "청약·공급", r"청약|분양|공급|신도시|택지|공공주택|입주|착공|인허가"),
    ("rent", "전세·임대", r"전세|월세|임대|임차|보증금|깡통"),
    ("rebuild", "재건축·정비", r"재건축|재개발|정비사업|리모델링|정비구역"),
    ("tax", "세금", r"세금|보유세|종부세|양도세|취득세|공시가|과세"),
]

# ECOS: (이름, 통계표, 주기, 항목코드)
ECOS_SERIES = [
    ("base", "한국은행 기준금리", "722Y001", "M", "0101000"),
    ("mortgage", "주택담보대출 금리(예금은행, 신규취급)", "121Y006", "M", "BECBLA0302"),
    ("usdkrw", "원/달러 환율(매매기준율)", "731Y001", "D", "0000001"),
    ("cpi", "소비자물가지수(2020=100)", "901Y009", "M", "0"),
]


import http.cookiejar
OPENER = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def get(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with OPENER.open(req, timeout=20) as r:  # 쿠키를 받아야 넘어가는 사이트(국토부)가 있어요
                return r.read()
        except Exception as e:  # noqa: BLE001 - 어떤 오류든 다시 시도
            err = e
            time.sleep(2 * (i + 1))
    raise err


def category(title):
    for key, _, pat in CATEGORIES:
        if re.search(pat, title):
            return key
    return "market"


def clean(s):
    s = html.unescape(re.sub(r"<[^>]+>", "", s or ""))
    return re.sub(r"\s+", " ", s).strip()


def to_kst(s):
    try:
        return parsedate_to_datetime(s).astimezone(KST).strftime("%Y-%m-%d %H:%M")
    except Exception:  # noqa: BLE001
        try:
            return datetime.fromisoformat(s.strip()[:19]).strftime("%Y-%m-%d %H:%M")
        except Exception:  # noqa: BLE001
            return None


def parse_rss(raw):
    root = ET.fromstring(raw)
    for it in root.iter("item"):
        yield {
            "title": clean(it.findtext("title")),
            "link": (it.findtext("link") or "").strip(),
            "date": to_kst(it.findtext("pubDate") or it.findtext("{http://purl.org/dc/elements/1.1/}date") or ""),
            "source": clean(it.findtext("source")),
            "author": clean(it.findtext("author") or it.findtext("{http://purl.org/dc/elements/1.1/}creator")
                            or it.findtext("category")),
        }


def collect_gov(log):
    out = []
    for dept, urls in GOV_FEEDS:
        for url in urls:
            try:
                items = list(parse_rss(get(url)))
            except Exception as e:  # noqa: BLE001
                log.append(f"{dept} 보도자료 실패 ({url}): {e}")
                continue
            kept = [i for i in items if GOV_RELEVANT.search(i["title"])]
            log.append(f"{dept} 보도자료 {len(items)}건 중 {len(kept)}건 ({url})")
            if items:
                log.append(f"  예: {items[0]['title'][:40]} / {items[0]['date']} / {items[0]['author']}")
            for i in kept:
                src = dept if dept != "정책브리핑" else (i["author"] or dept)
                out.append({**i, "kind": "gov", "source": src, "cat": category(i["title"])})
            break
    for dept, q in GOV_SEARCH:
        try:
            items = list(parse_rss(get(gnews_url(q, "30d"))))
        except Exception as e:  # noqa: BLE001
            log.append(f"{dept} 정책브리핑 검색 실패: {e}")
            continue
        kept = []
        for i in items:
            title = re.sub(r"\s+-\s+[^-]+$", "", i["title"])
            title = re.sub(r"\s+-\s+(전체|정책뉴스|카드/한컷|멀티미디어|뉴스|[ |])+$", "", title)
            if GOV_RELEVANT.search(title) and not EXCLUDE.search(title):
                kept.append({**i, "title": title, "kind": "gov", "source": "정책브리핑", "cat": category(title)})
        log.append(f"{dept} 정책브리핑 검색 {len(items)}건 중 {len(kept)}건")
        if items:
            log.append(f"  예: {items[0]['title'][:50]} / {items[0]['source']}")
        out += kept
    return out


def gnews_url(q, when="7d"):
    return "https://news.google.com/rss/search?" + urllib.parse.urlencode(
        {"q": f"{q} when:{when}", "hl": "ko", "gl": "KR", "ceid": "KR:ko"})


def collect_news(log):
    out = []
    for q in NEWS_QUERIES:
        try:
            items = list(parse_rss(get(gnews_url(q))))
        except Exception as e:  # noqa: BLE001
            log.append(f"뉴스 '{q}' 실패: {e}")
            continue
        n = 0
        for i in items:
            title = i["title"]
            src = i["source"]
            if src and title.endswith(" - " + src):
                title = title[: -len(src) - 3]
            if not RELEVANT.search(title) or EXCLUDE.search(title) or EXCLUDE_SRC.search(src or ""):
                continue
            out.append({**i, "title": title, "kind": "news", "cat": category(title)})
            n += 1
        log.append(f"뉴스 '{q}' {len(items)}건 중 {n}건")
    return out


def ecos_windows(cycle, today, sample):
    """조회 기간을 나눠요. 체험용 키는 한 번에 10줄만 주니까 10칸씩 잘라 여러 번 물어봐요."""
    if cycle == "D":
        days = [today - timedelta(days=i) for i in range(400 if not sample else 30, -1, -1)]
        keys = [d.strftime("%Y%m%d") for d in days]
        step = 10 if sample else 1000
        if sample:  # 체험용 키: 최근 30일만 (주말 빼면 약 20일)
            return [(keys[i], keys[min(i + 13, len(keys) - 1)]) for i in range(0, len(keys), 14)]
        return [(keys[0], keys[-1])]
    months = []
    y, m = today.year, today.month
    for _ in range(61):
        months.append(f"{y}{m:02d}")
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    months.reverse()
    if not sample:
        return [(months[0], months[-1])]
    return [(months[i], months[min(i + 9, len(months) - 1)]) for i in range(0, len(months), 10)]


def collect_ecos(log, key, today):
    sample = not key
    key = key or "sample"  # 키가 없으면 ECOS 체험용 키(한 번에 최대 10줄)
    out = {}
    for sid, name, table, cycle, item in ECOS_SERIES:
        pts, unit, err = {}, "", None
        for start, end in ecos_windows(cycle, today, sample):
            url = f"https://ecos.bok.or.kr/api/StatisticSearch/{key}/json/kr/1/{10 if sample else 1000}/{table}/{cycle}/{start}/{end}/{item}"
            try:
                data = json.loads(get(url))
            except Exception as e:  # noqa: BLE001
                err = str(e)
                continue
            rows = (data.get("StatisticSearch") or {}).get("row") or []
            if not rows and "RESULT" in data:
                err = json.dumps(data, ensure_ascii=False)[:150]
            for r in rows:
                if r.get("DATA_VALUE") not in (None, ""):
                    pts[r["TIME"]] = float(r["DATA_VALUE"])
                    unit = r.get("UNIT_NAME", unit)
        if not pts:
            log.append(f"ECOS {name} 실패: {err}")
            continue
        pts = sorted(pts.items())
        out[sid] = {"name": name, "unit": unit, "cycle": cycle, "points": [list(p) for p in pts]}
        log.append(f"ECOS {name} {len(pts)}개 (처음 {pts[0][0]}, 마지막 {pts[-1][0]} {pts[-1][1]})")
    return out, sample


def search_failed(log):
    """Google 뉴스 검색이 절반 넘게 실패했는지. 한두 개만 실패한 건 다음 실행에서 채워져서 괜찮다."""
    failed = sum("검색 실패:" in line or line.startswith("뉴스 '") and "' 실패:" in line for line in log)
    return failed * 2 > len(GOV_SEARCH) + len(NEWS_QUERIES)


def norm(title):
    return re.sub(r"[^0-9A-Za-z가-힣]", "", title)[:40]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    args = ap.parse_args()
    now = datetime.now(KST)
    path = os.path.join(args.store, "news.json")
    old = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            old = json.load(f)

    log = []
    fresh = collect_gov(log) + collect_news(log)
    indicators, sample = collect_ecos(log, os.environ.get("ECOS_KEY", "").strip(), now)

    # 합치기: 같은 제목(앞 40자)은 하나만. 처음 본 시각을 남겨 '새 소식' 표시에 써요.
    since = (now - timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%d")
    seen, items = set(), []
    for it in fresh + old.get("items", []):
        k = norm(it["title"])
        if not k or k in seen or not it.get("date") or it["date"] < since:
            continue
        if it["kind"] == "gov" and not GOV_RELEVANT.search(it["title"]):
            continue
        if it["kind"] == "gov" and it.get("source") in ("금융위원회", "기획재정부"):  # 예전 저장분 이름 정리
            it["source"] = "정책브리핑"
        if it["kind"] == "news" and (EXCLUDE.search(it["title"]) or EXCLUDE_SRC.search(it.get("source") or "")):
            continue
        seen.add(k)
        prev = next((o for o in old.get("items", []) if norm(o["title"]) == k), None)
        # 첫 실행 때는 모두 '새 소식'이 되지 않게 기사 시각을 그대로 써요
        it["firstSeen"] = (prev or {}).get("firstSeen") or (now.strftime("%Y-%m-%d %H:%M") if old else it["date"])
        items.append(it)
    items.sort(key=lambda i: i["date"], reverse=True)
    items = [i for i in items if i["kind"] == "gov"] + [i for i in items if i["kind"] == "news"][:300]
    items.sort(key=lambda i: i["date"], reverse=True)

    # 지표는 이번에 못 받았으면 예전 값을 그대로 둬요.
    ind = old.get("indicators", {})
    ind.update(indicators)

    # 검색이 거의 다 실패했으면 갱신 시각을 그대로 둬서 새로 받은 것처럼 보이지 않게 해요.
    failed = search_failed(log)
    result = {
        "updatedAt": old.get("updatedAt") if failed and old else now.strftime("%Y-%m-%d %H:%M"),
        "categories": {k: v for k, v, _ in CATEGORIES} | {"market": "시장"},
        "items": items,
        "indicators": ind,
        "ecosSample": sample,
        "log": log,
    }
    os.makedirs(args.store, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False)
    print("\n".join(log))
    print(f"뉴스·정책 {len(items)}건 저장 (정부 {sum(i['kind'] == 'gov' for i in items)}건)")
    if failed or (not items and not ind):
        sys.exit("뉴스 검색을 제대로 못 받았어요. 예전 기사는 그대로 두고 보충 실행에서 다시 받아요.")


if __name__ == "__main__":
    main()
