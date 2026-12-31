"""Use synthetic Hong Kong copy to exercise the local advisory checker."""
import importlib.util
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "catalog-local/zh-hk-copy/scripts/check_facts.py"
spec = importlib.util.spec_from_file_location("check_facts", SCRIPT)
check_facts = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check_facts)


class CopyFacts(unittest.TestCase):
    def test_flags_possible_fact_drift(self):
        cases = (
            ("會員享七折", "會員享三折", "折扣"),
            ("會員享8折5", "會員享8折", "折扣"),
            ("減30%", "加30%", "折扣"),
            ("30% off", "30%", "折扣"),
            ("首30名有優惠", "首3名有優惠", "數字"),
            ("首30名有優惠", "30名有優惠", "數字"),
            ("共三十份", "共三份", "數字"),
            ("三位成人", "三位成人同一位小童", "數字"),
            ("每位HK$1,280", "每位HK$128", "金額"),
            ("每人兩張", "每單兩張", "條件"),
            ("報名至12月31日", "報名至12月30日", "限期"),
            ("報名須於12月31日前完成", "報名須於12月31日完成", "限期"),
            ("本月底前登記", "即日起登記", "限期"),
            ("星期五下午四點", "星期五上午四點", "限期"),
            ("只限新客", "只限舊客", "條件"),
            ("指定分店適用", "分店適用", "條件"),
            ("部分分店適用", "分店適用", "條件"),
            ("最多可用三次", "可用三次", "條件"),
            ("最高減$300", "減$300", "條件"),
            ("不設退款", "設退款", "否定詞"),
            ("唔包運費", "包運費", "否定詞"),
            ("滿$300減$50", "滿$50減$300", "金額"),
        )
        for original, draft, category in cases:
            with self.subTest(original=original, draft=draft):
                self.assertIn(category, " ".join(check_facts.changes(original, draft)))

    def test_calendar_words_do_not_consume_commercial_terms(self):
        for week in ("周", "週", "星期", "禮拜"):
            for before, after, kind in (
                ("每" + week + "三次", "每" + week + "三", "單位"),
                ("首" + week + "三折", "首" + week + "三成", "折扣"),
                ("至" + week + "五", "由" + week + "五", "限期"),
            ):
                with self.subTest(before=before, after=after):
                    for left, right in ((before, after), (after, before)):
                        self.assertIn(kind, " ".join(check_facts.changes(left, right)))

    def test_commercial_offer_changes_in_both_directions(self):
        cases = (
            ("每月HK$100", "每年HK$100", "收費周期"),
            ("月費 100 港元", "年費 100 港元", "收費周期"),
            ("滿HK$300減HK$50", "HK$300減HK$50", "金額門檻"),
            ("消費達 300 港元減 50 港元", "消費 300 港元減 50 港元", "金額門檻"),
            ("HK$99起", "HK$99", "起價條件"),
            ("低至 99 港元", "99 港元", "起價條件"),
            ("買一送一", "買一送二", "買贈數量"),
            ("買2件送1件", "買1件送2件", "買贈數量"),
        )
        for before, after, label in cases:
            for left, right in ((before, after), (after, before)):
                with self.subTest(original=left, draft=right):
                    self.assertIn(label, " ".join(check_facts.changes(left, right)))

    def test_price_and_delivery_changes_in_both_directions(self):
        for before, after, label in (
            ("HKD100", "USD100", "金額"),
            ("TotalHKD 100", "TotalUSD 100", "金額"),
            ("HK$100，200件", "HK$100200件", "金額"),
            ("優惠價HKD1,280.50", "優惠價USD1280.50", "金額"),
            ("HK$1,280.50", "HK$1280.05", "金額"),
            ("HK$1,28", "HK$128", "金額"),
            ("HK$1234,567", "HK$1234567", "金額"),
            ("HK$1,2800", "HK$12800", "金額"),
            ("免費送貨", "送貨收費", "條件"),
            ("免費送貨", "送貨", "條件"),
            ("送貨免收費", "送貨收費", "條件"),
            ("每週 HK$100", "每日 HK$100", "收費周期"),
            ("按星期 USD100", "每月 USD100", "收費周期"),
            ("滿HKD100減HKD10", "HKD100減HKD10", "金額門檻"),
        ):
            for left, right in ((before, after), (after, before)):
                with self.subTest(left=left, right=right):
                    self.assertIn(label, " ".join(check_facts.changes(left, right)))

    def test_price_format_and_frequency_controls(self):
        for before, after in (
            ("HK$1,280", "HK$1280"),
            ("滿HKD1,280.50", "滿 hkd 1280.50"),
            ("USD1,234,567起", "USD 1234567 起"),
            ("每週HKD100", "每星期 HKD 100"),
            ("每日HK$100", "每天 HK$100"),
            ("免費送貨", "送貨免費"),
            ("免費送貨", "送貨免收費"),
            ("每月收費HK$100", "月費HK$100"),
            ("按日期", "依照日期"),
            ("按天氣調整", "依照天氣調整"),
        ):
            with self.subTest(before=before, after=after):
                self.assertEqual(list(check_facts.changes(before, after)), [])

    def test_promo_code_is_a_name_not_a_price(self):
        found = " ".join(check_facts.changes("優惠代碼XHKD100", "優惠代碼XUSD100"))
        self.assertIn("型號", found)
        self.assertNotIn("金額", found)

    def test_equivalent_commercial_offers(self):
        cases = (
            ("每月HK$100", "月費 HK ＄ １００"),
            ("每年 100 港元", "按年 100 港元"),
            ("滿HK$300減HK$50", "消費達 HK$ ３００ 減 HK$50"),
            ("低至HK$99", "由 HK $ 99 起"),
            ("買２件送１件", "買 2 件 贈 1 件"),
        )
        for before, after in cases:
            with self.subTest(before=before, after=after):
                self.assertEqual(list(check_facts.changes(before, after)), [])
        # Normal uses of 起 and 滿 with no price must not generate commercial terms.
        self.assertFalse(any(
            category in ("from_price", "threshold")
            for (category, _), _ in check_facts.facts("起身後滿載而歸")
        ))

    def test_clock_checks_preserve_decimal_units(self):
        for prefix in ("", "低至", "由"):
            for unit in ("成", "元", "公斤", "%"):
                with self.subTest(prefix=prefix, unit=unit):
                    price = prefix + "三點五"
                    for source, draft in ((price + "折", price + unit), (price + unit, price + "折")):
                        self.assertIn("折扣", " ".join(check_facts.changes(source, draft)))
        for start, end in (
            ("10點起", "10點止"), ("由十時半", "至十時半"),
            ("十點半集合", "十點正集合"),
            ("10點之前", "10點之後"), ("十點或之前", "十點或之後"),
        ):
            self.assertIn("限期", " ".join(check_facts.changes(start, end)))

    def test_direction_and_qualifier_changes(self):
        for before, after in (
            ("優惠至12月", "優惠由12月起"),
            ("至2026年12月", "由2026年12月起"),
            ("至六月", "由六月起"),
            ("至2026年", "由2026年起"),
            ("至10點", "由10點"),
            ("至10:30", "由10:30起"),
            ("至午夜", "由午夜起"),
            ("至周五", "由周五"),
            ("至今晚", "由今晚"),
            ("延至12月底", "由12月底"),
            ("到十二月尾", "由十二月尾開始"),
            ("優惠至12月31日", "優惠由12月31日"),
            ("報名到6月30日", "報名由6月30日起"),
            ("至六月三十日", "由六月三十日起"),
            ("優惠由 2026/12/31 起", "優惠至 2026/12/31"),
            ("6月30日起", "6月30日止"),
            ("截至6月30日", "由6月30日起"),
            ("只供會員使用", "會員使用"),
            ("限於指定分店", "指定分店"),
            ("未必適用", "適用"),
        ):
            with self.subTest(before=before):
                self.assertTrue(list(check_facts.changes(before, after)))
                self.assertTrue(list(check_facts.changes(after, before)))
        for before, after in (
            ("優惠至１２月３１日", "優惠至 12月31日"),
            ("由6月30日起", "由 6月30日 起"),
            ("優惠至12月", "優惠至 １２月"),
            ("由2026年12月起", "由 2026年 12月 起"),
            ("由2027年12月起", "由 2027 年 １２月 起"),
            ("優惠至2027年12月31日", "優惠至 ２０２７ 年 12 月 31 日"),
            ("由10:30起", "由 10 : 30 起"),
            ("送到門口", "送上門"),
            ("歡迎到場參加", "歡迎嚟參加"),
        ):
            with self.subTest(before=before):
                self.assertEqual(list(check_facts.changes(before, after)), [])

    def test_retains_same_facts_across_wording_and_layout_changes(self):
        original = "只限首３０名，享七折。\r\n報名至12月31日。"
        draft = "七折優惠只限首30名。報名至12月31日。"
        # Changing the order of protected tokens can flag a difference.
        self.assertTrue(list(check_facts.changes(original, draft)))
        reordered_layout = "只限首 30 名參加。\n即享七折，報名至12月31日。"
        self.assertEqual(list(check_facts.changes(original, reordered_layout)), [])
        self.assertEqual(list(check_facts.changes("網絡版軟件即將推出。", "準備推出網絡版軟件。")), [])

    def test_model_names(self):
        for before, after in (("iPhone 17 Pro Max 現貨", "iPhone 17 Pro 現貨"), ("Galaxy S26", "Galaxy S25")):
            for left, right in ((before, after), (after, before)):
                self.assertIn("型號", " ".join(check_facts.changes(left, right)))
        for before, after in (("iPhone 17 Pro 現貨", "現貨iPhone17 pro"), ("App 即將推出", "應用程式即將推出")):
            self.assertNotIn("型號", " ".join(check_facts.changes(before, after)))

    def test_only_new_high_risk_claims_are_flagged(self):
        for claim in ("保證根治", "全港最平", "全港No.1", "零風險", "冇副作用"):
            with self.subTest(claim=claim):
                self.assertIn("高風險", " ".join(check_facts.changes("有助改善膚質", claim)))
                self.assertNotIn("高風險", " ".join(check_facts.changes(claim, claim)))
        self.assertNotIn("高風險", " ".join(check_facts.changes("交按金", "交保證金")))

    def test_draft_wording(self):
        for draft, label in (("软件教學", "簡體"), ("网頁", "簡體"), ("軟體教學", "香港"), ("數位行銷", "香港")):
            with self.subTest(draft=draft):
                self.assertIn(label, " ".join(check_facts.wording(draft)))
        hong_kong = "佢哋睇緊網絡版軟件，着數喺户口度攞，唔該俾啲意見，十數位客人嚟咗。"
        self.assertEqual(list(check_facts.wording(hong_kong)), [])

    def test_cli_only_reports_categories_and_lines(self):
        with tempfile.TemporaryDirectory() as directory:
            source_path = Path(directory) / "原文-只供內部.txt"
            draft_path = Path(directory) / "改稿-只供內部.txt"
            original = "只供內部\r\n優惠價 HK$1,280\r\n".encode("utf-8")
            draft = "只供內部\n優惠價 HK$128\n".encode("utf-8")
            source_path.write_bytes(original)
            draft_path.write_bytes(draft)
            result = self.run_checker(source_path, draft_path)
            self.assertEqual(result.returncode, 1)
            self.assertIn("原文第 2 行", result.stdout)
            self.assertIn("改稿第 2 行", result.stdout)
            self.assertEqual(result.stderr, "")
            for private_text in ("優惠價", "HK$", "1,280", "128", "只供內部", directory):
                self.assertNotIn(private_text, result.stdout)
            self.assertEqual(source_path.read_bytes(), original)
            self.assertEqual(draft_path.read_bytes(), draft)

            result = self.run_checker(source_path, source_path)
            self.assertEqual(result.returncode, 0)
            self.assertIn("規則未發現改動", result.stdout)
            self.assertIn("核對", result.stdout)

            draft_path.write_bytes(b"\xff")
            result = self.run_checker(source_path, draft_path)
            self.assertEqual(result.returncode, 2)
            self.assertEqual(result.stdout, "")
            self.assertIn("UTF-8", result.stderr)
            self.assertNotIn("只供內部", result.stderr)

    @staticmethod
    def run_checker(source_path, draft_path):
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(SCRIPT), str(source_path), str(draft_path)],
            capture_output=True,
            encoding="utf-8",
            check=False,
        )


if __name__ == "__main__":
    unittest.main()
