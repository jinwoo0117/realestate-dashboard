"""수집·집계 규칙 시험: python3 -m unittest discover -s tests"""
import contextlib
import datetime as dt
import io
import json
import math
import random
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_extra as bx  # noqa: E402
import collect  # noqa: E402
import guard  # noqa: E402
import health  # noqa: E402

C = collect.C


def raw(day=5, price="100,000", dong="", cancel="", apt="가나아파트", floor=3, kind="중개거래", ym="202612"):
    return {"sggCd": "11440", "umdNm": "공덕동", "jibun": "1", "aptNm": apt, "aptDong": dong, "excluUseAr": "84.9",
            "floor": str(floor), "dealAmount": price, "dealYear": ym[:4], "dealMonth": str(int(ym[4:])), "dealDay": str(day),
            "buildYear": "2020", "dealingGbn": kind, "cdealType": cancel, "cdealDay": "26.12.20" if cancel else ""}


def row(**k):
    return collect.make_row(raw(**k), "11440")


class Merge(unittest.TestCase):
    def test_same_condition_trades_are_kept(self):
        self.assertEqual(len(collect.index_rows([row(), row()])), 2)

    def test_dong_filled_later_is_not_new(self):
        old = row()
        old[C["firstSeen"]] = "2026-12-10"
        pairs = collect.match_old([row(dong="101")], [old])
        self.assertIs(pairs[0][1], old)

    def test_cancel_then_report_again(self):
        old = row()
        fresh = [row(cancel="O"), row(dong="101")]
        self.assertTrue(all(prev is old for _, prev in collect.match_old(fresh, [old])))
        self.assertEqual(len(collect.index_rows(fresh)), 2)

    def test_really_new(self):
        self.assertIsNone(collect.match_old([row(price="110,000")], [row()])[0][1])


class CollectRun(unittest.TestCase):
    """API 대신 가짜 응답으로 수집을 끝까지 돌려 본다."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = Path(tmp.name)
        self.data = {}
        self.down = False

    def run_day(self, day, *extra):
        def fetch(code, ym, key, mock=None):
            if self.down:
                raise collect.Unreachable("연결 실패")
            return self.data.get(ym, []) if code == "11440" else []
        argv = ["collect.py", "--store", str(self.store), "--today", day, "--history", "5", *extra]
        with mock.patch.object(collect, "fetch_month", fetch), mock.patch.object(sys, "argv", argv), \
                mock.patch.dict("os.environ", {"DATA_GO_KR_KEY": "x"}), contextlib.redirect_stdout(io.StringIO()):
            try:
                collect.main()
                return 0
            except SystemExit as e:
                return e.code

    def meta(self):
        return json.loads((self.store / "meta.json").read_text(encoding="utf-8"))

    def test_failure_is_reported_and_dates_stay(self):
        self.data = {ym: [raw(ym=ym)] for ym in ("202612", "202611", "202610", "202609", "202608")}
        self.assertEqual(self.run_day("2026-12-20"), 0)
        first = self.meta()
        self.assertTrue(first["ok"])
        self.down = True
        self.assertTrue(self.run_day("2026-12-21"))
        after = self.meta()
        self.assertFalse(after["ok"])
        self.assertEqual((after["tradeDay"], after["updatedAt"]), ("2026-12-20", first["updatedAt"]))
        # 다시 연결되면 그 사이 새 거래가 '새 거래'로 잡힌다
        self.down = False
        self.data["202612"].append(raw(day=9, price="120,000"))
        self.assertEqual(self.run_day("2026-12-22"), 0)
        self.assertEqual((self.meta()["tradeDay"], self.meta()["prevTradeDay"]), ("2026-12-22", "2026-12-20"))
        new = [r for r in collect.load_month(self.store, "202612") if r[C["firstSeen"]] == "2026-12-22"]
        self.assertEqual([(r[C["price"]], r[C["newHigh"]]) for r in new], [(120000, 1)])

    def test_if_needed_skips_after_success(self):
        self.data = {"202612": [raw()]}
        self.run_day("2026-12-20")
        self.down = True
        self.assertEqual(self.run_day("2026-12-20", "--if-needed"), 0)
        self.assertTrue(self.meta()["ok"])

    def test_late_cancel_is_found_in_old_month(self):
        self.data = {ym: [raw(ym=ym)] for ym in ("202612", "202611", "202610", "202609", "202608")}
        self.run_day("2026-12-20")
        self.data["202608"] = [raw(ym="202608", cancel="O")]
        self.run_day("2026-12-21")
        self.assertEqual(collect.load_month(self.store, "202608")[0][C["cancel"]], 1)

    def test_sudden_shrink_is_not_saved(self):
        self.data = {ym: [raw(ym=ym, floor=i) for i in range(600)] for ym in ("202612", "202611", "202610")}
        self.run_day("2026-12-20")
        self.data["202611"] = []
        self.assertTrue(self.run_day("2026-12-21"))
        self.assertEqual(len(collect.load_month(self.store, "202611")), 600)


class Stats(unittest.TestCase):
    def test_index_recovers_true_path_when_mix_changes(self):
        """비싼 집과 싼 집이 팔리는 비율이 달라져도 진짜 시세 움직임을 찾는다."""
        rnd = random.Random(1)
        months = [f"2025{m:02d}" for m in range(1, 13)]
        truth = {ym: 1 + 0.01 * i for i, ym in enumerate(months)}
        units = []
        for i in range(600):
            level, u = (200000 if i % 2 else 50000), {}
            for k, ym in enumerate(months):
                if rnd.random() < (0.1 + 0.04 * k if i % 2 else 0.6 - 0.04 * k):
                    u[ym] = level * truth[ym] * math.exp(rnd.gauss(0, 0.04))
            units.append(u)
        out = {ym: v for ym, v, _ in bx.price_index(units, months, 8)}
        for ym in months:
            self.assertAlmostEqual(out[ym] / 100, truth[ym], delta=0.012)

    def test_index_needs_enough_data(self):
        self.assertEqual(bx.price_index([{"202501": 1, "202502": 2}], ["202501", "202502"], 8), [])

    def test_index_change(self):
        series = [[f"{y}{m:02d}", v, 9] for y, v in ((2025, 100), (2026, 110)) for m in range(1, 13)]
        self.assertEqual(bx.index_change(series, ["202610", "202611", "202612"], ["202510", "202511", "202512"]), 10.0)

    def test_odd_trades(self):
        tr = [("2026-01-05", 100), ("2026-02-05", 102), ("2026-03-05", 60), ("2026-04-05", 98), ("2026-05-05", 175)]
        self.assertEqual(bx.odd_trades({"u": tr}), {("u", "2026-03-05", 60), ("u", "2026-05-05", 175)})

    def test_gifts_are_not_market(self):
        self.assertFalse(collect.is_market(row(kind="직거래")))
        self.assertFalse(collect.is_market(row(cancel="O")))
        self.assertTrue(collect.is_market(row()))


class Safety(unittest.TestCase):
    def test_guard(self):
        self.assertEqual(guard.problems({"a": 10000, "b": 100}, {"a": 9000, "b": 10, "c": 5}), [])
        self.assertEqual(len(guard.problems({"a": 10000, "b": 100}, {"a": 100})), 2)

    def test_health_notices_old_trades(self):
        day = dt.date(2026, 12, 22)
        self.assertIsNone(health.trade_problem({"tradeDay": "2026-12-21"}, day))
        self.assertIn("2일째", health.trade_problem({"tradeDay": "2026-12-20"}, day))
        self.assertIn("받은 적이", health.trade_problem({}, day))


if __name__ == "__main__":
    unittest.main()
