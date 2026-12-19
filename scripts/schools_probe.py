"""학교알리미 오픈API 응답 확인용 임시 스크립트 (키 값은 출력하지 않음)."""
import json, os, urllib.request, urllib.parse
KEY = os.environ.get("SCHOOLINFO_KEY", "").strip()
def call(params):
    q = urllib.parse.urlencode({"apiKey": KEY, **params})
    with urllib.request.urlopen(urllib.request.Request("https://www.schoolinfo.go.kr/openApi.do?" + q, headers={"User-Agent": "Mozilla/5.0"}), timeout=60) as r:
        return json.loads(r.read().decode("utf-8", "replace"))
d = call({"apiType": "51", "schulKndCode": "03", "sidoCode": "11", "sggCode": "11680", "pbanYr": "2025"})
for row in d["list"][:2]:
    print(json.dumps(row, ensure_ascii=False))
d = call({"apiType": "0", "schulKndCode": "03", "sidoCode": "11", "sggCode": "11680"})
print(json.dumps(d["list"][0], ensure_ascii=False))
for sido in ("11", "41", "28"):
    for yr in ("2026", "2025"):
        try:
            d = call({"apiType": "51", "schulKndCode": "03", "sidoCode": sido, "pbanYr": yr})
            lst = d.get("list") or []
            print(sido, yr, len(lst), d.get("resultMsg"), sorted({r.get("ADRCD_CD", "")[:5] for r in lst})[:50])
        except Exception as e:
            print(sido, yr, "ERR", e)
d = call({"apiType": "0", "schulKndCode": "03", "sidoCode": "41"})
print("경기 기본정보", len(d.get("list") or []))
