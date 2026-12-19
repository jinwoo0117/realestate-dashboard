"""청약홈 수도권 아파트 분양 공고 수집기.

한국부동산원 청약홈 API (공공데이터포털, api.odcloud.kr) 를 직접 호출한다.
  - 분양정보: ApplyhomeInfoDetailSvc  (공고 목록, 주택형별 분양가)
  - 경쟁률:   ApplyhomeInfoCmpetRtSvc  (주택형별 경쟁률, 당첨 가점)

최근 N일 안에 모집공고가 난 공고는 매번 다시 받고, 그보다 오래된 공고는
STORE/apply.json 에 그대로 남겨 둔다 (지난 공고 경쟁률·가점 기록용).

사용법:
    export DATA_GO_KR_KEY=일반인증키(Decoding)
    python scripts/apply.py --store store
"""

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

DETAIL = "https://api.odcloud.kr/api/ApplyhomeInfoDetailSvc/v1"
CMPET = "https://api.odcloud.kr/api/ApplyhomeInfoCmpetRtSvc/v1"
KST = timezone(timedelta(hours=9))
SIDO = ("서울", "경기", "인천")
KINDS = {  # 종류: (공고 목록, 주택형)
    "apt": ("getAPTLttotPblancDetail", "getAPTLttotPblancMdl"),
    "remndr": ("getRemndrLttotPblancDetail", "getRemndrLttotPblancMdl"),
}


def call(base, op, key, params, tries=3):
    q = {"serviceKey": key, "page": 1, "perPage": 1000, "returnType": "JSON", **params}
    url = f"{base}/{op}?{urllib.parse.urlencode(q)}"
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                body = json.loads(r.read().decode("utf-8"))
            rows = body.get("data")
            if rows is None:
                raise RuntimeError(f"{op}: 예상과 다른 응답 {str(body)[:200]}")
            return rows
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "ignore")[:200]
            last = RuntimeError(f"{op}: HTTP {e.code} {detail}")
            if e.code in (401, 403):
                break
        except Exception as e:  # 끊김, 시간 초과
            last = e
        time.sleep(2 * (i + 1))
    raise RuntimeError(f"{op} 실패: {last}")


def g(row, *names):
    for n in names:
        v = row.get(n)
        if v not in (None, ""):
            return v
    return None


def sido_of(row):
    area = g(row, "SUBSCRPT_AREA_CODE_NM") or ""
    addr = g(row, "HSSPLY_ADRES") or ""
    for s in SIDO:
        if area.startswith(s) or addr.startswith(s):
            return s
    return None


def notice(row, kind):
    return {
        "id": str(g(row, "HOUSE_MANAGE_NO")), "pblancNo": str(g(row, "PBLANC_NO") or ""), "kind": kind,
        "name": g(row, "HOUSE_NM"), "addr": g(row, "HSSPLY_ADRES"), "sido": sido_of(row),
        "type": g(row, "HOUSE_DTL_SECD_NM", "HOUSE_SECD_NM"), "households": g(row, "TOT_SUPLY_HSHLDCO"),
        "builder": g(row, "CNSTRCT_ENTRPS_NM"), "seller": g(row, "BSNS_MBY_NM"), "tel": g(row, "MDHS_TELNO"),
        "url": g(row, "PBLANC_URL", "HMPG_ADRES"), "home": g(row, "HMPG_ADRES"),
        "moveIn": g(row, "MVN_PREARNGE_YM"),
        "dates": {
            "notice": g(row, "RCRIT_PBLANC_DE"),
            "special": [g(row, "SPSPLY_RCEPT_BGNDE"), g(row, "SPSPLY_RCEPT_ENDDE")],
            "rank1Local": g(row, "GNRL_RNK1_CRSPAREA_RCPTDE", "GNRL_RNK1_CRSPAREA_RCEPT_PD"),
            "rank1Etc": g(row, "GNRL_RNK1_ETC_AREA_RCPTDE", "GNRL_RNK1_ETC_GG_RCPTDE"),
            "rank2Local": g(row, "GNRL_RNK2_CRSPAREA_RCPTDE"),
            "receipt": [g(row, "RCEPT_BGNDE", "SUBSCRPT_RCEPT_BGNDE"), g(row, "RCEPT_ENDDE", "SUBSCRPT_RCEPT_ENDDE")],
            "winner": g(row, "PRZWNER_PRESNATN_DE"),
            "contract": [g(row, "CNTRCT_CNCLS_BGNDE"), g(row, "CNTRCT_CNCLS_ENDDE")],
        },
        "rules": {
            "speculative": g(row, "SPECLT_RDN_EARTH_AT") == "Y",      # 투기과열지구
            "adjusted": g(row, "MDAT_TRGET_AREA_SECD") == "Y",        # 조정대상지역
            "priceCap": g(row, "PARCPRC_ULS_AT") == "Y",              # 분양가상한제
            "publicLand": g(row, "PUBLIC_HOUSE_EARTH_AT") == "Y",     # 공공택지
            "redevelop": g(row, "IMPRMN_BSNS_AT") == "Y",             # 정비사업
        },
    }


def house_type(row):
    return {
        "model": g(row, "MODEL_NO"), "type": g(row, "HOUSE_TY"),
        "area": g(row, "SUPLY_AR"), "supply": g(row, "SUPLY_HSHLDCO"), "special": g(row, "SPSPLY_HSHLDCO"),
        "price": g(row, "LTTOT_TOP_AMOUNT"),  # 분양 최고가, 만원
    }


def competition(row):
    return {
        "model": g(row, "MODEL_NO"), "type": g(row, "HOUSE_TY"), "supply": g(row, "SUPLY_HSHLDCO"),
        "rank": g(row, "SUBSCRPT_RANK_CODE"), "reside": g(row, "RESIDE_SENM", "RESIDE_SECD_NM", "RESIDE_SECD"),
        "req": g(row, "REQ_CNT"), "rate": g(row, "CMPET_RATE"),
    }


def score(row):
    return {
        "model": g(row, "MODEL_NO"), "type": g(row, "HOUSE_TY"), "reside": g(row, "RESIDE_SENM", "RESIDE_SECD_NM"),
        "min": g(row, "LWET_SCORE"), "max": g(row, "TOP_SCORE"), "avg": g(row, "AVRG_SCORE"),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    ap.add_argument("--days", type=int, default=150, help="최근 며칠 안의 공고를 다시 받을지")
    args = ap.parse_args()
    key = os.environ.get("DATA_GO_KR_KEY", "")
    if not key:
        sys.exit("DATA_GO_KR_KEY 환경변수가 없어요.")

    store = Path(args.store)
    path = store / "apply.json"
    old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"notices": {}}
    notices = old["notices"]
    since = (datetime.now(KST) - timedelta(days=args.days)).strftime("%Y-%m-%d")
    errors, shown_fields = [], False

    for kind, (list_op, mdl_op) in KINDS.items():
        try:
            rows = call(DETAIL, list_op, key, {"cond[RCRIT_PBLANC_DE::GTE]": since})
        except Exception as e:
            errors.append(str(e))
            print(f"{kind} 공고 목록 실패: {e}", flush=True)
            continue
        if rows and not shown_fields:
            print("공고 필드:", ", ".join(rows[0].keys()), flush=True)
            shown_fields = True
        picked = [notice(r, kind) for r in rows]
        picked = [n for n in picked if n["sido"] and n["id"] != "None"]
        print(f"{kind}: 전국 {len(rows)}건 중 수도권 {len(picked)}건", flush=True)
        for n in picked:
            prev = notices.get(n["id"], {})
            try:
                n["types"] = [house_type(r) for r in call(DETAIL, mdl_op, key, {"cond[HOUSE_MANAGE_NO::EQ]": n["id"]})]
            except Exception as e:
                errors.append(str(e))
                n["types"] = prev.get("types", [])
            n["competition"], n["scores"] = prev.get("competition", []), prev.get("scores", [])
            if kind == "apt" and (n["dates"]["special"][0] or n["dates"]["receipt"][0] or "9") <= datetime.now(KST).strftime("%Y-%m-%d"):
                for op, field, conv in (("getAPTLttotPblancCmpet", "competition", competition),
                                        ("getAptLttotPblancScore", "scores", score)):
                    try:
                        got = call(CMPET, op, key, {"cond[HOUSE_MANAGE_NO::EQ]": n["id"]})
                        if got:
                            n[field] = [conv(r) for r in got]
                            if not prev.get(f"_{field}_shown"):
                                print(f"{op} 필드:", ", ".join(got[0].keys()), flush=True)
                    except Exception as e:
                        errors.append(str(e))
            notices[n["id"]] = n
            time.sleep(0.1)

    out = {"updatedAt": datetime.now(KST).strftime("%Y-%m-%d %H:%M"), "notices": notices, "errors": errors[:20]}
    store.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print(f"청약 공고 저장: {len(notices)}건 (오류 {len(errors)}건)")
    for e in errors[:10]:
        print(" -", e)


if __name__ == "__main__":
    main()
