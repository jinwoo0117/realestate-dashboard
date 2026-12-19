"""KOSIS 표 찾기용 일회성 점검 (키는 출력하지 않음)."""
import json, os, ssl, urllib.parse, urllib.request
KEY = os.environ.get("KOSIS_KEY", "")
print("key length", len(KEY))
def get(url, **q):
    q["apiKey"] = KEY
    u = url + "?" + urllib.parse.urlencode(q)
    try:
        with urllib.request.urlopen(u, timeout=40) as r:
            t = r.read().decode("utf-8", "replace")
    except Exception as e:
        return f"ERR {e}"
    try:
        return json.loads(t)
    except Exception:
        return t[:300]
S = "https://kosis.kr/openapi/statisticsSearch.do"
cands = []
for nm in ["미분양주택현황", "시군구별 미분양", "공사완료후 미분양", "매입자거주지별 아파트매매", "주택건설실적 준공", "시군구별 주택 준공실적", "아파트 입주예정"]:
    d = get(S, method="getList", searchNm=nm, sort="RANK", startCount=1, resultCount=12, format="json", jsonVD="Y")
    print("\n## search", nm)
    if isinstance(d, list):
        for x in d:
            print(" ", x.get("ORG_ID"), x.get("TBL_ID"), x.get("TBL_NM"), "|", x.get("STAT_NM"), "|", x.get("STRT_PRD_DE"), "~", x.get("END_PRD_DE"))
            cands.append((x.get("ORG_ID"), x.get("TBL_ID")))
    else:
        print(" ", str(d)[:300])
D = "https://kosis.kr/openapi/Param/statisticsParameterData.do"
seen = set()
for org, tbl in cands[:40]:
    if (org, tbl) in seen: continue
    seen.add((org, tbl))
    for n in (2, 3, 1, 4):
        q = dict(method="getList", itmId="ALL", format="json", jsonVD="Y", prdSe="M", newEstPrdCnt=1, orgId=org, tblId=tbl)
        for i in range(1, n + 1): q[f"objL{i}"] = "ALL"
        d = get(D, **q)
        if isinstance(d, list) and d:
            print(f"\n## data {org} {tbl} objL={n} rows={len(d)} keys={list(d[0].keys())}")
            for x in d[:6]:
                print("  ", {k: x.get(k) for k in ("C1", "C1_NM", "C2", "C2_NM", "C3_NM", "ITM_ID", "ITM_NM", "UNIT_NM", "PRD_DE", "DT")})
            nm1 = sorted({x.get("C1_NM") for x in d})[:40]; print("   C1:", nm1)
            nm2 = sorted({str(x.get("C2_NM")) for x in d})[:30]; print("   C2:", nm2)
            break
        else:
            last = str(d)[:160]
    else:
        print(f"\n## data {org} {tbl}: fail {last}")
