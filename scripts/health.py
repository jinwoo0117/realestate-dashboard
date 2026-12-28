"""자동 수집 고장 알림.

매 실행 끝에 돌아요. 어떤 단계가 실패했거나 자료가 너무 오래됐으면
GitHub 이슈 '집봄 자동 수집 점검'에 댓글을 남겨요(주인을 @멘션해서 메일·앱 알림이 가요).
아침·저녁 실행에서 자료를 못 받은 건 보충 실행이 한 번 더 받아 보고, 그래도 안 되면 알려요.
다시 정상이 되면 '정상으로 돌아왔어요' 댓글을 남기고 이슈를 닫아요.
"""
import argparse, datetime as dt, json, os, urllib.request
from pathlib import Path

API = "https://api.github.com"
TITLE = "집봄 자동 수집 점검"
KST = dt.timezone(dt.timedelta(hours=9))
STEP_NAMES = {"store": "보관 자료 내려받기", "trades": "실거래가 수집", "apply": "청약 공고", "public": "공공주택 공고(LH·마이홈)", "rent": "전월세 수집", "news": "뉴스·금리", "history": "긴 집값 역사",
              "schools": "학교 정보", "supply": "지역 수급(KOSIS)", "geo": "역·단지 위치(OSM)", "geocode": "단지 주소 위치(카카오)",
              "build": "화면용 집계", "alerts": "관심 알림", "save": "자료 저장", "deploy": "사이트 배포"}


RETRIED = {"trades", "apply", "public", "rent", "news", "geocode"}  # 보충 실행이 다시 받는 단계


def can_wait(outcomes, others, will_retry):
    """보충 실행이 남아 있고, 문제가 다시 받으면 되는 단계뿐이면 아직 알리지 않는다."""
    failed = {k for k, v in outcomes.items() if v == "failure"}
    return bool(will_retry and failed and failed <= RETRIED and not others)


def gh(method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body else None, headers={
        "Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}", "Accept": "application/vnd.github+json",
        "Content-Type": "application/json", "User-Agent": "realestate-dashboard"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read() or "null")


def age_hours(s):
    if not s:
        return None
    s = s.replace(" ", "T")
    t = dt.datetime.fromisoformat(s)
    if t.tzinfo is None:
        t = t.replace(tzinfo=KST)
    return (dt.datetime.now(KST) - t).total_seconds() / 3600


def trade_problem(meta, today):
    """실거래를 끝까지 받은 마지막 날이 이틀 넘게 지났으면 알릴 말을 돌려준다."""
    day = meta.get("tradeDay")
    if not day:
        return "- ⚠️ **실거래가** 자료를 아직 끝까지 받은 적이 없어요"
    gap = (today - dt.date.fromisoformat(day)).days
    if gap >= 2:
        return f"- ⚠️ **실거래가** 자료가 {gap}일째 새로 안 들어왔어요 (마지막 {day})"
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--store", default="store")
    ap.add_argument("--site", default="site/data")
    ap.add_argument("--dry", action="store_true")
    a = ap.parse_args()
    outcomes = json.loads(os.environ.get("OUTCOMES", "{}"))
    problems = [f"- ❌ **{STEP_NAMES.get(k, k)}** 단계가 실패했어요" for k, v in outcomes.items() if v == "failure"]
    site = Path(a.site)
    meta_path = Path(a.store) / "meta.json"
    if meta_path.exists():
        p = trade_problem(json.loads(meta_path.read_text(encoding="utf-8")), dt.datetime.now(KST).date())
        if p:
            problems.append(p)

    def read(name):
        p = site / name
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None
    for name, label, limit in [("news.json", "뉴스·금리", 30), ("history.json", "긴 집값 역사", 24 * 40)] if site.exists() else []:
        d = read(name)
        h = age_hours((d or {}).get("updatedAt"))
        if d is None:
            problems.append(f"- ⚠️ **{label}** 자료 파일이 없어요")
        elif h is not None and h > limit:
            problems.append(f"- ⚠️ **{label}** 자료가 {h / 24:.1f}일째 새로 안 바뀌었어요")
    others = [p for p in problems if not p.startswith("- ❌")]
    repo = os.environ.get("GITHUB_REPOSITORY", "jinwoo0117/realestate-dashboard")
    owner = repo.split("/")[0]
    run = f"https://github.com/{repo}/actions/runs/{os.environ.get('GITHUB_RUN_ID', '')}"
    now = dt.datetime.now(KST).strftime("%Y-%m-%d %H:%M")
    print("점검 결과:", "문제 없음" if not problems else "\n".join(problems))
    if can_wait(outcomes, others, os.environ.get("WILL_RETRY") == "true"):
        print("1~2시간 뒤 보충 실행이 다시 받으니 아직 알리지 않아요.")
        return
    if a.dry:
        return
    issues = gh("GET", f"/repos/{repo}/issues?state=open&per_page=50")
    issue = next((i for i in issues if i["title"] == TITLE and "pull_request" not in i and i["user"]["login"] in (owner, "github-actions[bot]")), None)
    if problems:
        body = f"@{owner} {now} 자동 수집에서 문제가 생겼어요.\n\n" + "\n".join(problems) + f"\n\n실행 기록: {run}\n\n대부분은 연결이 잠깐 끊긴 거라 다음 실행에서 저절로 나아요. 이틀 넘게 계속되면 확인이 필요해요."
        if issue:
            gh("POST", f"/repos/{repo}/issues/{issue['number']}/comments", {"body": body})
        else:
            gh("POST", f"/repos/{repo}/issues", {"title": TITLE, "body": body})
    elif issue:
        gh("POST", f"/repos/{repo}/issues/{issue['number']}/comments", {"body": f"{now} 정상으로 돌아왔어요. 이 이슈를 닫을게요.\n\n실행 기록: {run}"})
        gh("PATCH", f"/repos/{repo}/issues/{issue['number']}", {"state": "closed"})


if __name__ == "__main__":
    main()
