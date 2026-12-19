import json, os, urllib.parse, urllib.request
K = os.environ.get("KOSIS_KEY", "")
def get(u):
    try:
        with urllib.request.urlopen(u, timeout=60) as r: return json.loads(r.read().decode("utf-8", "replace"))
    except Exception as e: return f"ERR {e}"
for code in ["901Y062", "901Y063", "901Y064", "901Y093", "901Y089", "901Y067"]:
    d = get(f"https://ecos.bok.or.kr/api/StatisticItemList/sample/json/kr/1/10/{code}")
    rows = d.get("StatisticItemList", {}).get("row", []) if isinstance(d, dict) else []
    print("ECOS", code, (rows[0].get("STAT_NAME") if rows else str(d)[:150]))
    for r in rows[:10]: print("   ", r.get("ITEM_CODE"), r.get("ITEM_NAME"), r.get("CYCLE"), r.get("START_TIME"), r.get("END_TIME"))
S = "https://kosis.kr/openapi/statisticsSearch.do"
for nm in ["아파트 매매가격지수", "주택매매가격지수", "KB 아파트 매매가격지수", "매매가격지수 서울"]:
    d = get(S + "?" + urllib.parse.urlencode(dict(method="getList", apiKey=K, searchNm=nm, sort="RANK", startCount=1, resultCount=10, format="json", jsonVD="Y")))
    print("\nKOSIS", nm)
    if isinstance(d, list):
        for x in d: print("  ", x.get("ORG_ID"), x.get("TBL_ID"), x.get("TBL_NM"), "|", x.get("STAT_NM"), "|", x.get("STRT_PRD_DE"), "~", x.get("END_PRD_DE"))
    else: print("  ", str(d)[:200])
