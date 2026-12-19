"""학교알리미 오픈API가 어떤 자료를 주는지 확인하는 임시 스크립트 (키 값은 출력하지 않음)."""
import json, os, urllib.request, urllib.parse
KEY = os.environ.get("SCHOOLINFO_KEY", "").strip()
print("키 길이", len(KEY))
def call(params):
    q = urllib.parse.urlencode({"apiKey": KEY, **params})
    for base in ("https://www.schoolinfo.go.kr/openApi.do", "http://www.schoolinfo.go.kr/openApi.do"):
        try:
            with urllib.request.urlopen(urllib.request.Request(base + "?" + q, headers={"User-Agent": "Mozilla/5.0"}), timeout=40) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:
            err = e
    return f"ERR {err}"
for t in list(range(0, 75)):
    raw = call({"apiType": str(t), "schulKndCode": "03", "sidoCode": "11", "sggCode": "11680", "pbanYr": "2025"})
    try:
        d = json.loads(raw)
    except Exception:
        print(t, "비JSON", raw[:160].replace("\n", " ").replace(KEY, "***")); continue
    lst = d.get("list") if isinstance(d, dict) else None
    if lst:
        print(t, "건수", len(lst), "필드", list(lst[0].keys())[:40])
        print("   예", json.dumps(lst[0], ensure_ascii=False)[:400])
    else:
        print(t, json.dumps(d, ensure_ascii=False)[:200])
