"""학교알리미 오픈API 출력 항목 설명 확인용 임시 스크립트."""
import io, urllib.request, subprocess, sys
subprocess.run([sys.executable, "-m", "pip", "install", "-q", "openpyxl"], check=True)
import openpyxl
raw = urllib.request.urlopen(urllib.request.Request("https://www.schoolinfo.go.kr/download/OpenAPI_Output.xlsx", headers={"User-Agent": "Mozilla/5.0"}), timeout=60).read()
wb = openpyxl.load_workbook(io.BytesIO(raw), read_only=True)
for ws in wb.worksheets:
    print("== 시트", ws.title)
    cur = None
    for row in ws.iter_rows(values_only=True):
        cells = [str(c).strip() for c in row if c not in (None, "")]
        if not cells:
            continue
        line = " | ".join(cells)
        if any(k in line for k in ("진로", "진학", "졸업", "apiType", "51", "62", "63", "64")) or (cur and len(cells) <= 6):
            print(line[:300])
