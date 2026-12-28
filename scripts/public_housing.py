"""공공주택(LH·SH·GH·HUG 등) 모집공고 수집기.

  - LH:     한국토지주택공사 분양임대공고문 조회 (공공데이터포털 15058530). 토지·상가는 빼고 주택만.
  - LH 상세: 공고별 상세정보 조회 (15057999). 접수 중·예정 공고의 접수 일시, 안내사항, 공고문 PDF 주소를 붙여요.
            공고문 파일은 내려받지 않고 주소만 화면에 연결해요 (LH 누리집이 자동 수집을 막아 둔 파일이라서).
  - 마이홈: 국토교통부 마이홈포털 공공주택 모집공고 (공공데이터포털 15108420). LH 외 기관이 올린 공고도 들어 있어요.
  - 소식:   SH 미리내집·장기전세, HUG 든든전세처럼 공고 목록 API가 없는 곳은 뉴스 검색(제목·링크만)으로 보충해요.

두 API는 DATA_GO_KR_KEY를 같이 쓰지만 활용신청은 따로 해야 해요. 신청 전이면 'noaccess'로 적어 두고 넘어가요.
받은 자료는 출처별로 STORE/public.json에 두고, 겹치는 공고를 합치는 일은 화면용 집계(build.py) 때 해요.

사용법:
    export DATA_GO_KR_KEY=일반인증키(Decoding)
    python scripts/public_housing.py --store store
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import news

LH = "https://apis.data.go.kr/B552555/lhLeaseNoticeInfo1/lhLeaseNoticeInfo1"
LH_DETAIL = "https://apis.data.go.kr/B552555/lhLeaseNoticeDtlInfo1/getLeaseNoticeDtlInfo1"
MYHOME = "https://apis.data.go.kr/1613000/HWSPR02"
KST = timezone(timedelta(hours=9))
LH_TYPES = {"05": "분양주택", "06": "임대주택", "13": "주거복지", "39": "신혼희망타운"}
MYHOME_OPS = {"rent": "rsdtRcritNtcList", "sale": "ltRsdtRcritNtcList"}
MYHOME_SIDO = {"11": "서울", "28": "인천", "41": "경기"}
LOOKBACK_DAYS = 180   # 공고일이 이만큼 지난 공고까지 받아요
KEEP_CLOSED_DAYS = 60  # 접수가 끝난 공고를 화면에 남겨 두는 기간
NOT_HOUSING = re.compile(r"상가|어린이집|토지|용지|주차장|업무시설|근린생활")

NEWS_QUERIES = ["미리내집 모집", "SH 장기전세주택 모집", "HUG 든든전세주택 모집", "LH 든든전세 모집",
                "GH 경기주택도시공사 입주자 모집", "iH 인천도시공사 입주자 모집"]
NEWS_PROGRAM = re.compile(r"미리\s?내\s?집|장기전세|든든전세|든든주택|전세임대|장기안심|행복주택|매입임대|공공임대|국민임대|신혼희망타운|공공분양")
NEWS_ACTION = re.compile(r"모집|공고|공급|청약|접수|입주자")


class NoAccess(Exception):
    """활용신청을 아직 안 했거나 승인 전."""


def fetch(url, params, key, tries=6):
    full = f"{url}?{urllib.parse.urlencode({'serviceKey': key, **params})}"
    last, left, i = None, tries, 0
    while left > 0:
        try:
            with urllib.request.urlopen(full, timeout=40) as r:
                text = r.read().decode("utf-8", "replace")
            if re.search(r"SERVICE_?\s?KEY_?\s?IS_?\s?NOT_?\s?REGISTERED|SERVICE_?\s?ACCESS_?\s?DENIED", text, re.I):
                raise NoAccess(text[:200])
            return json.loads(text)
        except NoAccess:
            raise
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                raise NoAccess(f"HTTP {e.code}") from None
            last = f"HTTP {e.code}"
        except Exception as e:  # noqa: BLE001 - 끊김, 시간 초과, JSON이 아닌 응답
            last = f"{type(e).__name__}: {e}"
            if "timed out" in str(e):  # 연결이 통째로 막힌 날은 오래 매달리지 않고 보충 실행에 맡겨요
                left -= 2
        left, i = left - 1, i + 1
        if left > 0:
            time.sleep(2 * i)
    raise RuntimeError(f"{url.rsplit('/', 1)[-1]} 실패: {last}")


def day(v):
    """2026.12.28 / 20261228 / 2026-12-28 → 2026-12-28. 날짜가 아니면 None."""
    d = re.sub(r"\D", "", str(v or ""))[:8]
    return f"{d[:4]}-{d[4:6]}-{d[6:]}" if len(d) == 8 and d[:2] == "20" else None


def number(v):
    s = re.sub(r"[^\d.]", "", str(v or ""))
    try:
        return float(s) if s else None
    except ValueError:
        return None


# ---- LH ----

def lh_rows(body):
    """응답은 [{dsSch: …}, {resHeader: …, dsList: […]}] 모양이다."""
    parts = body if isinstance(body, list) else [body]
    if not any(isinstance(p, dict) and ("dsList" in p or "resHeader" in p) for p in parts):
        raise RuntimeError(f"LH: 예상과 다른 응답 {str(body)[:200]}")
    return [r for p in parts for r in (p.get("dsList") or [])]


CAPITAL = r"서울|경기|인천|수도권"
OTHER = r"부산|대구|광주|대전|울산|세종|강원|충북|충남|충청|전북|전남|전라|경북|경남|경상|제주"


def in_capital(region, name):
    if re.search(CAPITAL, f"{region or ''} {name or ''}"):
        return True
    return "전국" in (region or "") and not re.search(OTHER, name or "")  # 지역이 '전국'이어도 이름에 다른 지역이 있으면 뺀다


def lh_item(r):
    name, region = (r.get("PAN_NM") or "").strip(), r.get("CNP_CD_NM") or ""
    if not name or NOT_HOUSING.search(f"{name} {r.get('AIS_TP_CD_NM') or ''}") or not in_capital(region, name):
        return None
    if "전국" in region:  # 이름에 지역이 적혀 있으면 그 지역으로 보여 줘요
        region = next((full for short, full in (("서울", "서울특별시"), ("경기", "경기도"), ("인천", "인천광역시")) if short in name), region)
    return {
        "id": "lh-" + str(r.get("PAN_ID") or re.sub(r"\W", "", name)[:60]),
        "name": name, "region": region, "kind": r.get("UPP_AIS_TP_NM"), "type": r.get("AIS_TP_CD_NM"),
        "sale": str(r.get("UPP_AIS_TP_CD") or "") in ("05", "39"), "state": r.get("PAN_SS"),
        "notice": day(r.get("PAN_NT_ST_DT") or r.get("PAN_DT")), "end": day(r.get("CLSG_DT")),
        "url": r.get("DTL_URL") or r.get("DTL_URL_MOB"),
        "codes": {k: r.get(k) for k in ("SPL_INF_TP_CD", "CCR_CNNT_SYS_DS_CD", "PAN_ID", "UPP_AIS_TP_CD", "AIS_TP_CD")},
    }


def collect_lh(key, now, log):
    out, size = {}, 500
    for code, label in LH_TYPES.items():
        total = kept = 0
        for page in range(1, 11):
            rows = lh_rows(fetch(LH, {
                "PG_SZ": size, "PAGE": page, "UPP_AIS_TP_CD": code,
                "PAN_NT_ST_DT": (now - timedelta(days=LOOKBACK_DAYS)).strftime("%Y.%m.%d"),
                "CLSG_DT": (now + timedelta(days=LOOKBACK_DAYS)).strftime("%Y.%m.%d")}, key))
            if rows and page == 1:
                log.append(f"LH {label} 필드: {', '.join(rows[0])}")
            for r in rows:
                it = lh_item({"UPP_AIS_TP_CD": code, **r})
                if it:
                    out[it["id"]] = it
                    kept += 1
            total += len(rows)
            if len(rows) < size:
                break
        log.append(f"LH {label}: 전국 {total}건 중 수도권·전국 공고 {kept}건")
    return list(out.values())


def lh_detail(body):
    """상세정보 응답에서 접수 일시·안내사항·공고문 PDF 주소만 고른다. 이름이 Nm으로 끝나는 묶음은 항목 이름표라 건너뛴다."""
    parts = {}
    for p in body if isinstance(body, list) else [body]:
        parts.update({k: v for k, v in p.items() if isinstance(v, list)})
    if "resHeader" not in parts:
        raise RuntimeError(f"LH 상세: 예상과 다른 응답 {str(body)[:200]}")
    times, seen = [], set()
    for r in parts.get("dsSplScdl", []):
        when = (r.get("ACP_DTTM") or "").strip()
        what = (r.get("HS_SBSC_ACP_TRG_CD_NM") or r.get("SBD_LGO_NM") or "").strip()
        if re.search(r"\d", when) and (what, when) not in seen:  # 현장 접수 공고는 "~"만 와요
            seen.add((what, when))
            times.append([what, when])
    files = parts.get("dsAhflInfo", [])
    pdf = next((f.get("AHFL_URL") for f in files if "공고문" in (f.get("SL_PAN_AHFL_DS_CD_NM") or "") and "pdf" in (
        (f.get("SL_PAN_AHFL_DS_CD_NM") or "") + (f.get("CMN_AHFL_NM") or "")).lower()), None)
    info = "\n".join(v.strip() for r in parts.get("dsEtcInfo", []) for v in r.values() if isinstance(v, str) and v.strip())
    starts = [d for d in (day(w) for _, w in times) if d]
    out = {"times": times[:20], "pdf": pdf, "info": info[:4000]}
    if starts:
        out["begin"] = min(starts)
    winner = [d for d in (day(r.get("PZWR_ANC_DT")) for r in parts.get("dsSplScdl", [])) if d]
    if winner:
        out["winner"] = min(winner)
    return out


def add_lh_details(items, prev, key, today, log):
    """아직 접수가 안 끝난 LH 공고에 상세정보를 붙인다. 실패하면 지난번 것을 쓴다."""
    old, ok, bad = {i["id"]: i.get("detail") for i in prev}, 0, 0
    for it in items:
        codes = it.pop("codes", None)
        if old.get(it["id"]):
            it["detail"] = old[it["id"]]
        if not codes or (it.get("end") or "9") < today or bad >= 3:
            continue
        try:
            it["detail"] = lh_detail(fetch(LH_DETAIL, codes, key, tries=3))
            ok += 1
        except NoAccess:
            log.append("LH 상세정보: 활용신청이 필요하거나 아직 승인 전이에요")
            return
        except Exception as e:  # noqa: BLE001 - 상세정보는 없어도 목록은 보여줄 수 있다
            bad += 1
            log.append(f"LH 상세정보 실패 ({it['name'][:20]}): {e}")
    log.append(f"LH 상세정보: {ok}건 받음, {bad}건 실패")


# ---- 마이홈 ----

def myhome_rows(body):
    res = body.get("response") or body
    if str((res.get("header") or {}).get("resultCode")) == "03":  # 해당 지역에 공고가 없음
        return [], 0
    b = res.get("body")
    if not isinstance(b, dict):
        raise RuntimeError(f"마이홈: 예상과 다른 응답 {str(body)[:200]}")
    items = b.get("item")
    if items is None:
        items = b.get("items") or []
    if isinstance(items, dict):
        items = items.get("item", items)
    return [items] if isinstance(items, dict) else list(items or []), int(number(b.get("totalCount")) or 0)


def myhome_items(rows, sale, sido):
    """단지마다 한 줄씩 오는 자료를 공고 하나로 묶는다."""
    out = {}
    for r in rows:
        name = (r.get("pblancNm") or "").strip()
        if not name or NOT_HOUSING.search(name):
            continue
        pid = str(r.get("pblancId") or re.sub(r"\W", "", name)[:60])
        it = out.setdefault(pid, {
            "id": "mh-" + pid, "name": name, "org": r.get("suplyInsttNm"), "region": sido, "sale": sale,
            "kind": r.get("houseTyNm"), "type": r.get("suplyTyNm"), "state": r.get("sttusNm"),
            "notice": day(r.get("rcritPblancDe")), "begin": day(r.get("beginDe")), "end": day(r.get("endDe")),
            "winner": day(r.get("przwnerPresnatnDe")), "url": r.get("url") or r.get("pcUrl") or r.get("mobileUrl"),
            "homes": []})
        home = {"name": r.get("hsmpNm"), "addr": r.get("fullAdres") or " ".join(filter(None, [r.get("brtcNm"), r.get("signguNm")])),
                "count": number(r.get("suplyHoCo") or r.get("sumSuplyCo")),
                "deposit": number(r.get("rentGtn")), "monthly": number(r.get("mtRntchrg"))}  # 원 단위
        if sale:  # 분양가 = 계약금 + 중도금 + 잔금
            home["price"] = sum(number(r.get(k)) or 0 for k in ("enty", "prtpay", "surlus")) or None
        if home not in it["homes"]:
            it["homes"].append(home)
    return list(out.values())


def collect_myhome(key, now, log):
    out, size, shown = {}, 100, set()
    since = now - timedelta(days=LOOKBACK_DAYS)
    for kind, op in MYHOME_OPS.items():
        for code, sido in MYHOME_SIDO.items():
            rows = []
            for page in range(1, 31):
                got, total = myhome_rows(fetch(f"{MYHOME}/{op}", {
                    "brtcCode": code, "numOfRows": size, "pageNo": page,
                    "yrMtBegin": since.strftime("%Y%m"), "yrMtEnd": now.strftime("%Y%m")}, key))
                rows += got
                if got and kind not in shown:
                    shown.add(kind)
                    log.append(f"마이홈 {kind} 필드: {', '.join(got[0])}")
                if not got or len(rows) >= total:
                    break
            # 전세임대 수시모집처럼 오래전에 공고했어도 아직 접수 중이면 남긴다
            items = [i for i in myhome_items(rows, kind == "sale", sido)
                     if (i["notice"] or "9") >= since.strftime("%Y-%m-%d") or (i["end"] or "") >= now.strftime("%Y-%m-%d")]
            for it in items:
                prev = out.get(it["id"])
                if prev:  # 여러 시도에 걸친 공고
                    prev["homes"] += [h for h in it["homes"] if h not in prev["homes"]]
                    if it["region"] not in prev["region"]:
                        prev["region"] += "·" + it["region"]
                else:
                    out[it["id"]] = it
            log.append(f"마이홈 {kind} {sido}: {len(rows)}줄 → 공고 {len(items)}건")
    orgs = {}
    for it in out.values():
        orgs[it["org"]] = orgs.get(it["org"], 0) + 1
    log.append(f"마이홈 기관별 공고: {orgs}")
    return list(out.values())


# ---- 소식 ----

def keep_news(title):
    return bool(NEWS_PROGRAM.search(title) and NEWS_ACTION.search(title) and not news.EXCLUDE.search(title))


def collect_news(log):
    out, failed = [], 0
    for q in NEWS_QUERIES:
        try:
            items = list(news.parse_rss(news.get(news.gnews_url(q, "60d"))))
        except Exception as e:  # noqa: BLE001
            failed += 1
            log.append(f"소식 '{q}' 실패: {e}")
            continue
        n = 0
        for i in items:
            title, src = i["title"], i["source"]
            if src and title.endswith(" - " + src):
                title = title[: -len(src) - 3]
            if keep_news(title) and i["date"]:
                out.append({"title": title, "link": i["link"], "date": i["date"], "source": src})
                n += 1
        log.append(f"소식 '{q}' {len(items)}건 중 {n}건")
    if failed == len(NEWS_QUERIES):
        raise RuntimeError("소식 검색을 하나도 못 받았어요")
    return out


def group_news(items):
    """같은 모집을 다룬 기사는 최신 하나만 남기고 몇 건인지 적는다 (사업 이름과 모집 가구 수가 같으면 같은 모집)."""
    out, seen = [], {}
    for i in items:
        prog = NEWS_PROGRAM.search(i["title"])
        count = re.search(r"([\d,]+)\s?(?:가구|세대|호|채)", i["title"])
        key = (re.sub(r"\s", "", prog.group(0)), count.group(1).replace(",", "")) if prog and count else news.norm(i["title"])
        if key in seen:
            seen[key]["more"] += 1
        else:
            seen[key] = {**i, "more": 0}
            out.append(seen[key])
    return out


# ---- 합치기 (build.py가 불러 써요) ----

PROGRAMS = [  # 위에서부터 먼저 맞는 것 하나: (이름, 묶음, 규칙)
    ("미리내집", "jeonse", r"미리\s?내\s?집|장기전세주택\s?2|장기전세주택\s?Ⅱ"),
    ("장기전세", "jeonse", r"장기전세"),
    ("전세임대", "jeonse", r"전세임대"),
    ("든든전세", "jeonse", r"든든전세|든든주택"),
    ("통합공공임대", "rent", r"통합공공임대"),
    ("행복주택", "rent", r"행복주택"),
    ("신혼희망타운", "sale", r"신혼희망타운"),  # '신혼희망타운 행복주택'은 임대라서 행복주택이 먼저
    ("국민임대", "rent", r"국민임대"),
    ("영구임대", "rent", r"영구임대"),
    ("매입임대", "rent", r"매입임대"),
    ("공공임대", "rent", r"공공임대"),
]


def program_of(it):
    text = f"{it.get('name') or ''} {it.get('type') or ''} {it.get('kind') or ''}"
    for label, group, pat in PROGRAMS:
        if re.search(pat, text):
            if group == "rent" and re.search(r"전세형", text):
                group = "jeonse"
            return label, group
    if it.get("sale"):
        return "공공분양", "sale"
    return it.get("type") or "공공임대", "jeonse" if re.search(r"전세형", text) else "rent"


def short_org(org):
    for pat, label in ((r"토지주택공사|^LH", "LH"), (r"서울주택|^SH", "SH"), (r"경기주택|경기도시|^GH", "GH"),
                       (r"인천도시|^iH", "iH"), (r"주택도시보증|^HUG", "HUG")):
        if re.search(pat, org or "", re.I):
            return label
    return org or "기타"


def title_key(name):
    name = re.sub(r"[\[(][^\])]*(정정|변경|연장|재공고)[^\])]*[\])]", "", name)
    return re.sub(r"[^0-9A-Za-z가-힣]", "", name)


def pan_id(url):
    m = re.search(r"panId=(\w+)", url or "")
    return m and m.group(1)


def drop_corrected(rows):
    """정정공고가 나온 원래 공고는 빼고 최신 공고만 남긴다."""
    newest = {}
    for i in rows:
        k = (i["org"], title_key(i["name"]))
        if k not in newest or (i["notice"] or "", "정정" in i["name"]) > (newest[k]["notice"] or "", "정정" in newest[k]["name"]):
            newest[k] = i
    keep = {id(i) for i in newest.values()}
    return [i for i in rows if id(i) in keep or not (i["org"] == "LH" and (
        "정정" in newest[(i["org"], title_key(i["name"]))]["name"]))]


def merge(lh, myhome):
    """같은 LH 공고가 두 곳에 있으면 LH 공고에 마이홈의 접수 시작일·단지별 보증금을 붙인다. 공고 번호(panId)로 맞춘다."""
    out = [{**i, "org": "LH", "homes": [], "from": "LH"} for i in lh]
    index = {i["id"]: i for i in out}
    for m in myhome:
        m = {**m, "org": short_org(m.get("org")), "from": "마이홈"}
        same = index.get(f"lh-{pan_id(m.get('url'))}")
        if same:
            same.update({"homes": same["homes"] + m["homes"], "begin": m.get("begin"), "winner": m.get("winner"),
                         "end": same["end"] or m.get("end"), "from": "LH·마이홈"})
        else:
            out.append(m)
    out = drop_corrected(out)
    for i in out:
        for k in ("begin", "winner"):
            i[k] = i.get(k) or (i.get("detail") or {}).get(k)
        i["program"], i["group"] = program_of(i)
        if i["program"] == "전세임대":  # 살 집을 직접 찾는 방식이라 단지가 없고, 전국 물량이 시도마다 되풀이돼 적혀 있다
            i["homes"] = []
        counts = [h["count"] for h in i["homes"] if h.get("count")]
        i["households"] = round(sum(counts)) if counts else None
    out.sort(key=lambda i: i.get("notice") or "", reverse=True)
    return out


def alive(it, today):
    """접수가 끝난 지 오래된 공고, 마감일 없이 공고한 지 오래된 공고는 버린다."""
    limit = (today - timedelta(days=KEEP_CLOSED_DAYS)).strftime("%Y-%m-%d")
    return (it.get("end") or it.get("notice") or "9") >= limit


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    args = ap.parse_args()
    key = os.environ.get("DATA_GO_KR_KEY", "").strip()
    if not key:
        sys.exit("DATA_GO_KR_KEY 환경변수가 없어요.")
    now = datetime.now(KST)
    stamp = now.strftime("%Y-%m-%d %H:%M")
    path = Path(args.store) / "public.json"
    old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    log, failed, sources = [], [], {}
    for sid, label, run in (("lh", "LH", lambda: collect_lh(key, now, log)),
                            ("myhome", "마이홈", lambda: collect_myhome(key, now, log)),
                            ("news", "소식", lambda: collect_news(log))):
        prev = old.get(sid) or {"updatedAt": None, "items": []}
        try:
            fresh, status, at = run(), "ok", stamp
            if sid == "lh":
                add_lh_details(fresh, prev["items"], key, now.strftime("%Y-%m-%d"), log)
        except NoAccess as e:
            fresh, status, at = [], "noaccess", prev["updatedAt"]
            log.append(f"{label}: 활용신청이 필요하거나 아직 승인 전이에요 ({e})")
        except Exception as e:  # noqa: BLE001
            fresh, status, at = [], "error", prev["updatedAt"]
            failed.append(label)
            log.append(f"{label} 실패: {e}")
        # 새로 받은 것이 우선. 이번에 안 보이는 공고도 기간 안이면 남겨 둬요.
        by = {}
        for it in fresh + prev["items"]:
            by.setdefault(it["id"] if sid != "news" else news.norm(it["title"]), it)
        if sid == "news":
            since = (now - timedelta(days=60)).strftime("%Y-%m-%d")
            items = sorted((i for i in by.values() if i["date"] >= since), key=lambda i: i["date"], reverse=True)[:80]
        else:
            items = [i for i in by.values() if alive(i, now)]
        sources[sid] = {"status": status, "updatedAt": at, "items": items}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(sources, ensure_ascii=False), encoding="utf-8")
    print("\n".join(log))
    print("저장:", ", ".join(f"{k} {len(v['items'])}건({v['status']})" for k, v in sources.items()))
    if failed:
        sys.exit(f"{', '.join(failed)}을(를) 못 받았어요. 예전 자료는 그대로 두고 보충 실행에서 다시 받아요.")


if __name__ == "__main__":
    main()
