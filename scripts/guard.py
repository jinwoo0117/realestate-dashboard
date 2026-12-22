"""보관 자료(store 폴더)를 덮어쓰기 전에 줄어든 파일이 없는지 확인한다.

data 브랜치는 커밋 1개만 유지하며 강제로 덮어쓰기 때문에, 잘못된 store를 올리면 되돌릴 수 없다.
그래서 내려받은 직후 상태를 적어 두고(before), 올리기 직전에 비교한다(after).

사용법:
    python scripts/guard.py before --store store --state /tmp/store-before.json
    python scripts/guard.py after  --store store --state /tmp/store-before.json
"""
import argparse
import json
import sys
from pathlib import Path

SHRINK = 0.7  # 파일 크기가 예전의 70% 아래로 줄면 이상하다고 본다
SMALL = 5000  # 이보다 작은 파일(상태 기록 등)은 크기가 오르내려도 괜찮다


def snapshot(store):
    return {str(p.relative_to(store)): p.stat().st_size
            for p in sorted(store.rglob("*")) if p.is_file() and ".git" not in p.relative_to(store).parts}


def problems(before, after):
    out = []
    for name, size in before.items():
        if name not in after:
            out.append(f"{name} 파일이 사라졌어요")
        elif size >= SMALL and after[name] < size * SHRINK:
            out.append(f"{name} 파일이 {size:,}바이트에서 {after[name]:,}바이트로 줄었어요")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["before", "after"])
    ap.add_argument("--store", default="store")
    ap.add_argument("--state", required=True)
    a = ap.parse_args()
    now, state = snapshot(Path(a.store)), Path(a.state)
    if a.mode == "before":
        state.write_text(json.dumps(now), encoding="utf-8")
        print(f"보관 자료 {len(now)}개 파일, {sum(now.values()) / 1e6:.1f}MB")
        return
    bad = problems(json.loads(state.read_text(encoding="utf-8")), now)
    if bad:
        sys.exit("보관 자료가 줄어서 덮어쓰지 않아요:\n" + "\n".join(bad[:20]))
    print(f"보관 자료 확인 완료: {len(now)}개 파일")


if __name__ == "__main__":
    main()
