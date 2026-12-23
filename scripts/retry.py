"""못 받은 자료를 적어 두고, 조금 뒤 '보충 실행'이 필요한지 정해요.

GitHub이 빌려주는 컴퓨터에 따라 한국 사이트나 Google 뉴스 연결이 통째로 막히는 날이 있어요.
같은 컴퓨터에서 계속 다시 해도 소용이 없어서, 1~2시간 뒤 새 컴퓨터로 빠진 것만 다시 받아요.

  python scripts/retry.py note --store store    이번 실행에서 실패한 단계를 store/retry.json에 적기
  python scripts/retry.py plan --file retry.json  보충 실행을 할지, 무엇을 받을지 출력 (GITHUB_OUTPUT 형식)
"""
import argparse
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
FORMAT = "%Y-%m-%d %H:%M"
STALE_HOURS = 4  # 마지막 기록이 이보다 오래됐으면 정규 실행이 끝까지 못 간 것


def pending_steps(outcomes, before=()):
    """이번에 실패한 단계와, 앞에서 실패했는데 이번에는 돌지 않은 단계."""
    return [k for k, v in outcomes.items() if v == "failure" or (v == "skipped" and k in before)]


def read(path):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def plan(note, now):
    """(보충 실행을 할지, 받을 단계들). 단계가 비어 있으면 전부 받는다."""
    try:
        at = datetime.strptime(note["at"], FORMAT).replace(tzinfo=KST)
        steps = list(note["steps"])
    except (KeyError, TypeError, ValueError):
        return True, []
    if now - at > timedelta(hours=STALE_HOURS):
        return True, []
    return bool(steps), steps


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("command", choices=["note", "plan"])
    ap.add_argument("--store", default="store")
    ap.add_argument("--file", default="retry.json")
    args = ap.parse_args()
    now = datetime.now(KST)
    if args.command == "note":
        path = Path(args.store) / "retry.json"
        before = (read(path) or {}).get("steps", [])
        steps = pending_steps(json.loads(os.environ.get("OUTCOMES", "{}")), before)
        note = {"at": now.strftime(FORMAT), "steps": steps}
        path.write_text(json.dumps(note), encoding="utf-8")
        print("못 받은 단계:", ", ".join(steps) or "없음")
        return
    go, steps = plan(read(args.file), now)
    print(f"go={'true' if go else 'false'}")
    print(f"only={','.join(steps)}")


if __name__ == "__main__":
    main()
