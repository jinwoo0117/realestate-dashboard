"""학교알리미 오픈API 출력 항목 설명 확인용 임시 스크립트."""
import io, urllib.request, subprocess, sys
subprocess.run([sys.executable, "-m", "pip", "install", "-q", "openpyxl"], check=True)
import openpyxl
raw = urllib.request.urlopen(urllib.request.Request("https://www.schoolinfo.go.kr/download/OpenAPI_Output.xlsx", headers={"User-Agent": "Mozilla/5.0"}), timeout=60).read()
wb = openpyxl.load_workbook(io.BytesIO(raw), read_only=True)
for ws in wb.worksheets:
    if not any(k in ws.title for k in ("(10)", "(09)", "(0)")):
        continue
    print("== 시트", ws.title)
    for row in ws.iter_rows(values_only=True):
        cells = [str(c).strip() for c in row if c not in (None, "")]
        if cells and ("중" in " ".join(cells) or "전체" in " ".join(cells) or ws.title.endswith("(0)")):
            print(" | ".join(cells)[:200])
