"""관심 단지·지역 알림.

대시보드의 '관심 목록 → 알림 받기'로 만든 GitHub 이슈("관심 알림 설정")에 관심 목록이 JSON으로 들어 있어요.
이 스크립트는 그 이슈를 읽고, 오늘 새로 올라온 거래·신고가와 새 청약 공고를 찾아 이슈에 댓글로 남겨요.
이슈에 댓글이 달리면 GitHub이 메일·앱 알림을 보내 줘요.

보안: 저장소 주인이 만든 이슈만 읽어요(공개 저장소라 다른 사람이 이슈를 만들 수 있어서).
"""
import argparse
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

API = "https://api.github.com"
SITE = "https://{owner}.github.io/{name}/"
TITLE = "관심 알림 설정"


def gh(method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body else None, headers={
        "Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}", "Accept": "application/vnd.github+json",
        "Content-Type": "application/json", "User-Agent": "realestate-dashboard"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read() or "null")


def won(man):
    man = int(round(man))
    eok, rest = divmod(man, 10000)
    return f"{eok}억 {rest:,}" if eok and rest else f"{eok}억" if eok else f"{rest:,}만"


def unpack(latest):
    """latest.json은 단지·면적 정보를 한 번만 적어 둬서, 거래마다 다시 붙인다."""
    cx = [dict(zip(latest["cxColumns"], r)) for r in latest["cx"]]
    units = [{**cx[r[0]], **dict(zip(latest["unitColumns"][1:], r[1:]))} for r in latest["units"]]
    return [{**units[r[0]], **dict(zip(latest["columns"][1:], r[1:]))} for r in latest["trades"]]


def find_config(repo, owner):
    issues = gh("GET", f"/repos/{repo}/issues?state=open&creator={owner}&per_page=50&sort=created&direction=desc")
    for it in issues:
        if TITLE in it["title"] and "pull_request" not in it:
            m = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", it.get("body") or "", re.S)
            if m:
                try:
                    return it, json.loads(m.group(1))
                except json.JSONDecodeError:
                    print("설정 이슈의 JSON을 읽지 못했어요")
    return None, None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", default="site/data")
    ap.add_argument("--store", default="store")
    ap.add_argument("--dry", action="store_true", help="댓글을 달지 않고 내용만 출력")
    ap.add_argument("--config", help="이슈 대신 이 JSON 파일을 설정으로 사용(테스트용)")
    args = ap.parse_args()
    repo = os.environ.get("GITHUB_REPOSITORY", "jinwoo0117/realestate-dashboard")
    owner, name = repo.split("/")
    site = SITE.format(owner=owner, name=name)

    if args.config:
        issue, cfg = None, json.loads(Path(args.config).read_text(encoding="utf-8"))
    else:
        issue, cfg = find_config(repo, owner)
    if not cfg:
        print("알림 설정 이슈가 없어요. 대시보드 '관심 목록 → 알림 받기'에서 만들 수 있어요.")
        return

    state_path = Path(args.store) / "alerts.json"
    state = json.loads(state_path.read_text(encoding="utf-8")) if state_path.exists() else {}
    first_run = not state

    latest = json.loads((Path(args.site) / "latest.json").read_text(encoding="utf-8"))
    names = latest["regionNames"]
    today = latest["today"]
    trade_day = latest["tradeDay"]  # 실거래를 끝까지 받은 마지막 날
    trades = unpack(latest)

    regions = set(cfg.get("regions", []))
    sidos = {"서울": "11", "인천": "28", "경기": "41"}
    cx = {c["cid"]: c for c in cfg.get("complexes", [])}

    def in_regions(sgg):
        return sgg in regions or "수도권" in regions or any(s in regions and sgg.startswith(p) for s, p in sidos.items())

    lines = []
    # 1) 지난 알림 뒤에 새로 올라온 거래 (실거래를 끝까지 받은 날에만, 하루 한 번)
    if latest.get("tracking") and (state.get("tradeDay") or "") < trade_day:
        since = state.get("tradeDay") or latest["newSince"]
        new = [t for t in trades if since < (t["firstSeen"] or "") <= trade_day and not t["cancel"]]
        mine = [t for t in new if t["cid"] in cx]
        if mine:
            lines.append(f"### 관심 단지 새 거래 {len(mine)}건")
            for t in sorted(mine, key=lambda t: (t["apt"], -t["price"]))[:40]:
                hi = " **신고가**" if t["newHigh"] else ""
                lines.append(f"- [{t['apt']}]({site}#/c/{t['sgg']}/{t['cid']}) {t['area']:g}㎡ {t['floor']}층 "
                             f"**{won(t['price'])}** ({t['date']} 계약){hi}")
        reg_new = [t for t in new if in_regions(t["sgg"]) and t["cid"] not in cx]
        if reg_new:
            highs = [t for t in reg_new if t["newHigh"]]
            by = {}
            for t in reg_new:
                by[t["sgg"]] = by.get(t["sgg"], 0) + 1
            lines.append(f"### 관심 지역 새 거래 {len(reg_new)}건 (신고가 {len(highs)}건)")
            lines.append(", ".join(f"{names.get(k, k)} {v}건" for k, v in sorted(by.items(), key=lambda x: -x[1])[:15]))
            for t in sorted(highs, key=lambda t: -t["price"])[:15]:
                prev = f" (이전 최고 {won(t['prevMax'])})" if t["prevMax"] else ""
                lines.append(f"- 신고가 [{t['apt']}]({site}#/c/{t['sgg']}/{t['cid']}) {names.get(t['sgg'], '')} "
                             f"{t['area']:g}㎡ **{won(t['price'])}**{prev}")
        state["tradeDay"] = trade_day

    # 2) 관심 지역의 새 청약 공고
    if cfg.get("apply", True):
        ap_path = Path(args.site) / "apply.json"
        notices = json.loads(ap_path.read_text(encoding="utf-8")).get("notices", []) if ap_path.exists() else []
        seen = set(state.get("notices", []))
        fresh = [n for n in notices if n["id"] not in seen]
        want = [n for n in fresh if (n.get("sgg") and in_regions(n["sgg"])) or (not regions and not cx)]
        if want and not first_run:
            lines.append(f"### 관심 지역 새 청약 공고 {len(want)}건")
            for n in want[:20]:
                d = n.get("dates") or {}
                when = d.get("rank1Local") or d.get("remndr") or d.get("notice") or ""
                if isinstance(when, list):
                    when = when[0] or ""
                kind = "무순위" if n.get("kind") == "remndr" else "청약"
                lines.append(f"- [{n['name']}]({n.get('url') or site + '#/apply'}) {names.get(n.get('sgg'), n.get('sido', ''))} · "
                             f"{n.get('households') or '-'}세대 · {kind} 접수 {when}")
        state["notices"] = sorted(seen | {n["id"] for n in notices})[-2000:]

    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")

    if not lines:
        print("오늘은 알릴 게 없어요" + (" (첫 실행이라 지금까지 공고는 '본 것'으로 표시했어요)" if first_run else ""))
        return
    body = f"**{today} 관심 목록 알림** · [대시보드 열기]({site})\n\n" + "\n".join(lines)
    print(body)
    if issue and not args.dry:
        gh("POST", f"/repos/{repo}/issues/{issue['number']}/comments", {"body": body[:60000]})
        print(f"이슈 #{issue['number']}에 댓글을 남겼어요")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001 - 알림이 실패해도 배포는 계속
        print(f"알림 실패: {e}")
        sys.exit(0)
