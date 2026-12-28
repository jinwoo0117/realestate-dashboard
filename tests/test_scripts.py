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
import news  # noqa: E402
import public_housing as ph  # noqa: E402
import retry  # noqa: E402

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


class PublicHousing(unittest.TestCase):
    LH = [{"dsSch": [{"PAGE": "1"}]}, {"resHeader": [{"SS_CODE": "Y"}], "dsList": [
        {"PAN_ID": "1", "PAN_NM": "[정정공고]서울지역본부 든든전세주택 입주자 모집", "CNP_CD_NM": "서울특별시", "UPP_AIS_TP_NM": "주거복지",
         "AIS_TP_CD_NM": "매입임대", "PAN_SS": "접수중", "PAN_NT_ST_DT": "2026.12.10", "CLSG_DT": "2027.01.05", "DTL_URL": "https://apply.lh.or.kr/1"},
        {"PAN_ID": "2", "PAN_NM": "부산 행복주택 모집", "CNP_CD_NM": "부산광역시", "PAN_NT_ST_DT": "2026.12.10"},
        {"PAN_ID": "3", "PAN_NM": "2026년 전세임대 모집", "CNP_CD_NM": "전국", "PAN_NT_ST_DT": "2026.12.10"},
        {"PAN_ID": "4", "PAN_NM": "경기 단지내 상가 분양", "CNP_CD_NM": "경기도", "PAN_NT_ST_DT": "2026.12.10"}]}]
    MH = [{"pblancId": "9", "pblancNm": "서울지역본부 든든전세주택 입주자 모집", "suplyInsttNm": "한국토지주택공사", "rcritPblancDe": "20261210",
           "beginDe": "20261228", "endDe": "20270105", "hsmpNm": n, "brtcNm": "서울특별시", "signguNm": "마포구", "suplyHoCo": "10",
           "rentGtn": "200000000", "url": "https://apply.lh.or.kr/x.do?panId=1&mi=1"} for n in ("가", "나")]

    def test_lh_keeps_capital_housing_only(self):
        got = [ph.lh_item(r) for r in ph.lh_rows(self.LH)]
        self.assertEqual([i and i["id"] for i in got], ["lh-1", None, "lh-3", None])
        self.assertEqual((got[0]["notice"], got[0]["end"]), ("2026-12-10", "2027-01-05"))
        with self.assertRaises(RuntimeError):
            ph.lh_rows({"error": "x"})

    def test_lh_region_from_name(self):
        row = {**self.LH[1]["dsList"][0], "CNP_CD_NM": "전국"}
        self.assertEqual(ph.lh_item({**row, "PAN_NM": "매입임대 입주자 모집공고(경기도 김포시)"})["region"], "경기도")
        self.assertEqual(ph.lh_item({**row, "PAN_NM": "청년 매입임대 입주자 모집공고"})["region"], "전국")

    def test_lh_detail(self):
        body = [{"dsSch": []}, {"dsSplScdl": [{"SBD_LGO_NM": "가", "ACP_DTTM": "2027.01.04 10:00 ~ 2027.01.06 17:00", "PZWR_ANC_DT": "2027.05.27"}],
                                "dsAhflInfoNm": [{"AHFL_URL": "다운로드", "SL_PAN_AHFL_DS_CD_NM": "공고문(PDF)"}],
                                "dsAhflInfo": [{"AHFL_URL": "https://x/1", "SL_PAN_AHFL_DS_CD_NM": "공고문(hwp)", "CMN_AHFL_NM": "a.hwpx"},
                                               {"AHFL_URL": "https://x/2", "SL_PAN_AHFL_DS_CD_NM": "공고문(PDF)", "CMN_AHFL_NM": "a.pdf"}],
                                "dsEtcInfo": [{"ETC_CTS": "안내", "CRC_RSN": ""}], "resHeader": [{"SS_CODE": "Y"}]}]
        d = ph.lh_detail(body)
        self.assertEqual((d["pdf"], d["begin"], d["winner"], d["info"]), ("https://x/2", "2027-01-04", "2027-05-27", "안내"))
        self.assertEqual(d["times"], [["가", "2027.01.04 10:00 ~ 2027.01.06 17:00"]])

    def test_lh_detail_failure_keeps_previous(self):
        items = [{"id": "lh-1", "name": "가", "end": "2027-01-06", "codes": {"PAN_ID": "1"}}]
        with mock.patch.object(ph, "fetch", side_effect=RuntimeError("끊김")):
            ph.add_lh_details(items, [{"id": "lh-1", "detail": {"pdf": "u"}}], "k", "2026-12-28", [])
        self.assertEqual(items[0]["detail"], {"pdf": "u"})
        self.assertNotIn("codes", items[0])

    def test_same_notice_is_merged(self):
        rows = ph.merge([ph.lh_item(self.LH[1]["dsList"][0])], ph.myhome_items(self.MH, False, "서울"))
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0]["begin"], rows[0]["households"], rows[0]["program"], rows[0]["group"]),
                         ("2026-12-28", 20, "든든전세", "jeonse"))

    def test_other_agencies_are_not_merged(self):
        sh = [{**self.MH[0], "suplyInsttNm": "서울주택도시개발공사", "pblancNm": "제9차 장기전세주택2(미리내집) 모집"}]
        rows = ph.merge([], ph.myhome_items(sh, False, "서울"))
        self.assertEqual((rows[0]["org"], rows[0]["program"]), ("SH", "미리내집"))

    def test_jeonse_support_has_no_repeated_count(self):
        rows = [{"pblancId": "5", "pblancNm": "청년 전세임대 수시모집", "suplyInsttNm": "LH", "suplyHoCo": "5700", "brtcNm": "서울특별시"}]
        got = ph.merge([], ph.myhome_items(rows, False, "서울"))[0]
        self.assertEqual((got["homes"], got["households"]), ([], None))

    def test_myhome_single_row_and_empty(self):
        self.assertEqual(ph.myhome_rows({"response": {"body": {"totalCount": "1", "item": self.MH[0]}}}), ([self.MH[0]], 1))
        self.assertEqual(ph.myhome_rows({"response": {"body": {"totalCount": "0"}}}), ([], 0))
        self.assertEqual(ph.myhome_rows({"response": {"header": {"resultCode": "03", "resultMsg": "NODATA_ERROR"}}}), ([], 0))

    def test_long_open_notice_is_kept(self):
        now = ph.datetime(2026, 12, 28, 9, tzinfo=ph.KST)
        row = {**self.MH[0], "pblancNm": "청년 전세임대 수시모집", "rcritPblancDe": "20260224", "endDe": "20261231"}
        old = {**row, "pblancId": "8", "endDe": "20260301"}
        with mock.patch.object(ph, "fetch", return_value={"response": {"body": {"totalCount": 2, "item": [row, old]}}}):
            self.assertEqual([i["id"] for i in ph.collect_myhome("k", now, [])], ["mh-9"])

    def test_nationwide_label_with_other_region_is_dropped(self):
        self.assertFalse(ph.in_capital("전국", "[광주전남지역본부] 고령자 매입임대주택"))
        self.assertTrue(ph.in_capital("전국", "장애인 자립특화형 주택 입주자 모집공고(경기도 김포시)"))
        self.assertTrue(ph.in_capital("경기도", "광주역세권 행복주택"))

    def test_correction_replaces_original(self):
        mk = lambda i, name, day: {"id": f"lh-{i}", "name": name, "notice": day, "end": None, "url": ""}  # noqa: E731
        rows = ph.merge([mk(1, "[정정공고]수원 행복주택 모집", "2026-12-22"), mk(2, "수원 행복주택 모집", "2026-12-18"),
                         mk(3, "과천 신혼희망타운 행복주택 모집", "2026-12-16")], [])
        self.assertEqual([r["id"] for r in rows], ["lh-1", "lh-3"])
        self.assertEqual((rows[1]["program"], rows[1]["group"]), ("행복주택", "rent"))

    def test_news_about_same_recruitment_is_grouped(self):
        titles = ["HUG, 든든전세주택 900호 모집", "HUG 든든전세 900가구 모집", "SH, 미리내집 86세대 공급", "서울시 미리내집 823세대 모집"]
        got = ph.group_news([{"title": t} for t in titles])
        self.assertEqual([i["more"] for i in got], [1, 0, 0])

    def run_main(self, tmp, lh):
        with mock.patch.object(ph, "collect_lh", lh), mock.patch.object(ph, "fetch", side_effect=ph.NoAccess("HTTP 403")), mock.patch.object(ph, "collect_myhome", side_effect=ph.NoAccess("HTTP 403")), \
                mock.patch.object(ph, "collect_news", return_value=[]), mock.patch.dict("os.environ", {"DATA_GO_KR_KEY": "k"}), \
                mock.patch.object(sys, "argv", ["x", "--store", tmp]), contextlib.redirect_stdout(io.StringIO()):
            ph.main()
        return json.loads((Path(tmp) / "public.json").read_text(encoding="utf-8"))

    def test_failure_keeps_old_and_noaccess_is_quiet(self):
        future = (dt.date.today() + dt.timedelta(days=9)).isoformat()
        item = {**ph.lh_item(self.LH[1]["dsList"][0]), "end": future}
        with tempfile.TemporaryDirectory() as tmp:
            d = self.run_main(tmp, mock.Mock(return_value=[item]))
            self.assertEqual((d["lh"]["status"], d["myhome"]["status"]), ("ok", "noaccess"))
            with self.assertRaises(SystemExit):
                self.run_main(tmp, mock.Mock(side_effect=RuntimeError("끊김")))
            d = json.loads((Path(tmp) / "public.json").read_text(encoding="utf-8"))
            self.assertEqual((d["lh"]["status"], len(d["lh"]["items"])), ("error", 1))


class Safety(unittest.TestCase):
    def test_guard(self):
        self.assertEqual(guard.problems({"a": 10000, "b": 100}, {"a": 9000, "b": 10, "c": 5}), [])
        self.assertEqual(len(guard.problems({"a": 10000, "b": 100}, {"a": 100})), 2)

    def test_health_notices_old_trades(self):
        day = dt.date(2026, 12, 22)
        self.assertIsNone(health.trade_problem({"tradeDay": "2026-12-21"}, day))
        self.assertIn("2일째", health.trade_problem({"tradeDay": "2026-12-20"}, day))
        self.assertIn("받은 적이", health.trade_problem({}, day))


class Retry(unittest.TestCase):
    NOW = dt.datetime(2026, 12, 23, 8, 50, tzinfo=retry.KST)

    def test_plan(self):
        self.assertEqual(retry.plan({"at": "2026-12-23 07:29", "steps": []}, self.NOW), (False, []))
        self.assertEqual(retry.plan({"at": "2026-12-23 07:29", "steps": ["trades", "news"]}, self.NOW), (True, ["trades", "news"]))
        # 정규 실행이 끝까지 못 갔거나 기록을 못 읽으면 전부 다시 받는다
        self.assertEqual(retry.plan({"at": "2026-12-22 18:50", "steps": []}, self.NOW), (True, []))
        self.assertEqual(retry.plan(None, self.NOW), (True, []))

    def test_skipped_step_stays_pending(self):
        out = {"trades": "skipped", "rent": "skipped", "news": "failure", "apply": "success"}
        self.assertEqual(retry.pending_steps(out, ["trades", "apply"]), ["trades", "news"])

    def test_alert_waits_for_retry(self):
        bad = {"trades": "failure", "rent": "failure", "news": "success"}
        self.assertTrue(health.can_wait(bad, [], True))
        self.assertFalse(health.can_wait(bad, [], False))
        self.assertFalse(health.can_wait(bad, ["실거래가 3일째"], True))
        self.assertFalse(health.can_wait({**bad, "deploy": "failure"}, [], True))

    def test_news_search_failure(self):
        line = "뉴스 '{}' 실패: HTTP Error 503"
        gov = "금융위원회 정책브리핑 검색 실패: HTTP Error 503"
        self.assertTrue(news.search_failed([gov] * 3 + [line.format(q) for q in news.NEWS_QUERIES]))
        self.assertFalse(news.search_failed([line.format("전세 시장"), "국토교통부 보도자료 실패 (x): timed out"]))

    def test_news_failure_keeps_old_time(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "news.json"
            path.write_text(json.dumps({"updatedAt": "2026-12-23 07:25", "items": [], "indicators": {}}), encoding="utf-8")

            def down(url, tries=3):
                raise OSError("HTTP Error 503")
            with mock.patch.object(news, "get", down), mock.patch.object(sys, "argv", ["news.py", "--store", tmp]), \
                    contextlib.redirect_stdout(io.StringIO()), self.assertRaises(SystemExit) as end:
                news.main()
            self.assertTrue(end.exception.code)
            self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["updatedAt"], "2026-12-23 07:25")


if __name__ == "__main__":
    unittest.main()
