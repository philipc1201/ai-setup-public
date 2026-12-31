"""Flag possible changes to facts, new high-risk claims and non-Hong Kong wording in two local UTF-8 copies."""
import argparse
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path
import re
import sys
from unicodedata import normalize


ARABIC = r"[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?"
# Strip separators only within a complete, correctly grouped integer part.
GROUPED = re.compile(r"(?<![0-9])(?<![0-9][.,])[0-9]{1,3}(?:,[0-9]{3})+(?![0-9]|,[0-9])")
CHINESE = r"[零〇一二兩三四五六七八九十百千萬億]+(?:點[零〇一二三四五六七八九]+)?"
NUMBER = rf"(?:{ARABIC}|{CHINESE})"
CURRENCY = r"(?:HK\s*\$|US\s*\$|\$|(?:HKD|USD)(?=\s)|(?<![A-Za-z])(?:HKD|USD))"
PRICE = rf"(?:{CURRENCY}\s*{NUMBER}|{NUMBER}\s*(?:港元|美元|元|蚊))"
PERIOD = re.compile(r"(?:每\s*(?:個\s*)?|按\s*)(星期|禮拜|日(?!期)|天(?!氣)|[週周月年])|([月年])\s*費")
PERIOD_NAMES = {"天": "日", "周": "週", "星期": "週", "禮拜": "週"}
THRESHOLD = re.compile(rf"(?:滿|達)\s*({PRICE})", re.IGNORECASE)
FROM_PRICE = re.compile(
    rf"(?:低至\s*({PRICE})|(?:由\s*)?({PRICE})\s*(?:起售|起跳|起(?!碼)))",
    re.IGNORECASE,
)
GIFT = re.compile(
    rf"買\s*({NUMBER})\s*(?:件|份|張|套|盒|包|支|個|對|組)?\s*[送贈]\s*({NUMBER})"
)
DATE = (
    rf"(?:(?:{NUMBER}\s*年\s*)?{NUMBER}\s*月\s*{NUMBER}\s*[日號]"
    rf"|{ARABIC}[-/]{ARABIC}(?:[-/]{ARABIC})?|{NUMBER}\s*[日號]"
    rf"|(?:{NUMBER}\s*年\s*)?{NUMBER}\s*月(?:\s*[初中尾底])?"
    rf"|(?:{NUMBER}|今|明|本|下)\s*年(?:初|中|尾|底)?"
    r"|[0-9]{1,2}\s*:\s*[0-9]{2}"
    r"|午夜|年初|年尾|年底|年中"
    r"|今晚|聽晚|明晚|今早|聽朝|明早|今朝|今日|明天|今天"
    r"|(?:本|今個|下|下個)月(?:初|中|尾|底)?|月(?:尾|底)|聽日|明日"
    r"|(?:本|下)?(?:星期|禮拜|週|周)[一二三四五六日天]"
    r"|上午|下午|凌晨|晚上|中午|朝早|夜晚)"
)
# Date, clock and commercial tokens can overlap (每周三次, 三點五折).
# Scan independently so no time expression hides a quantity or discount.
DIRECTION = r"(?:[由自至到從]\s*)?"
ENDING = r"(?:\s*(?:或之前|或以前|之前|以前|之後|以後|為止|前|後|起計|起|開始|止|內))?"
CLOCK = re.compile(rf"{DIRECTION}{NUMBER}\s*[點時](?:半|正|{NUMBER}分?)?{ENDING}")
DEADLINE = re.compile(
    rf"{DIRECTION}{DATE}{ENDING}"
    r"|由即日起|即日起|截至|截止|直至|到期|限時|\b(?:before|until|by)\b",
    re.IGNORECASE,
)
PATTERNS = re.compile(
    rf"(?P<discount>{NUMBER}\s*折(?:\s*[一二三四五六七八九0-9](?![十百千萬億0-9]))?"
    rf"|(?:(?:減價?|加價?|慳)\s*)?{NUMBER}\s*(?:%|百分點)(?:\s*off\b)?|百分之\s*{NUMBER})"
    rf"|(?P<amount>{CURRENCY}\s*{NUMBER}"
    rf"|(?:首\s*)?{NUMBER}\s*(?:港元|美元|元|蚊|人|名|位|個|件|份|張|套|次|間|家|戶|毫升|公斤|公里"
    rf"|年|月|日|號|天|星期|小時|鐘|分鐘|秒|點|倍|成)"
    rf"|{ARABIC}(?:\s*:\s*[0-9]{{2}})?)"
    r"|(?P<condition>非免費|免費|免收費|送貨\s*收費|最高|最低|最多|最少|至少|上限|下限|不超過|不多於|不低於|不少於|不多過|唔超過"
    r"|或以上|或以下|以上|以下|超過|滿額|滿(?=\s*[0-9一二兩三四五六七八九十百千萬])"
    r"|首批|每人|每單|限量|限用|僅限|只限|限於|只供|只適用於|只適用|只可|先到先得|指定|部分|全線|全額"
    r"|新客戶?|舊客戶?|新會員|現有客戶|首次|除外|除非|視乎|如果|一經|須|需"
    r"|未必|並非|唔|冇|無|不|未滿|未經|\b(?:no|not|never|only|unless|up to|at least|at most)\b)",
    re.IGNORECASE,
)
# A Latin name containing a digit (iPhone 17 Pro Max, WhatsApp 0000 0000). Prices are handled above.
MODEL = re.compile(r"(?<![A-Za-z0-9])(?!(?i:HKD|USD)(?![A-Za-z]))[A-Za-z][A-Za-z0-9+-]*(?: [A-Za-z0-9+-]+)*")
# Claims that need evidence or are regulated in some trades. Only additions to the draft are reported.
RISK = re.compile(
    r"保證(?!金)|根治|治癒|斷尾|包醫|包好|(?:零|無|冇)(?:風險|副作用)|必賺|穩賺|永久|百分百|百分之百"
    r"|(?<![A-Za-z])No\.?\s*1(?![0-9])|全(?:港|城|球)(?:最|第一|唯一)|第一(?:品牌|名)",
    re.IGNORECASE,
)
# Section 2 and the wording list of SKILL.md. Terms that are also used in Hong Kong are left out.
WORDING = re.compile(
    r"軟體|硬體|網路|網際網路|視頻|登錄|智慧型手機|應用程序|計程車|捷運|賦能|助力"
    r"|數位(?=化|行銷|營銷|轉型|相機|內容|平台|廣告|產品|工具|媒體|服務|時代)"
)


def simplified(char):
    """True for a character in the Simplified set that has no Traditional (Big5) code."""
    if char in "体网个":  # Simplified forms that Big5 also happens to encode.
        return True
    if not "\u4e00" <= char <= "\u9fff" or char in "着户":  # Both are normal in Hong Kong text.
        return False
    try:
        char.encode("gb2312")
    except UnicodeEncodeError:
        return False
    try:
        char.encode("big5")
    except UnicodeEncodeError:
        return True
    return False


LABELS = {
    "deadline": "日期或限期",
    "discount": "折扣或百分比",
    "amount": "數字、金額或單位",
    "condition": "條件、範圍或否定詞",
    "period": "收費周期",
    "threshold": "金額門檻",
    "from_price": "起價條件",
    "gift": "買贈數量",
}


def facts(copy):
    """Return the detected tokens in reading order with their line numbers."""
    matches = []
    for line_number, line in enumerate(copy.splitlines(), start=1):
        # A Chinese clause separator (，) must not become a thousands comma.
        line = normalize("NFKC", line.replace("，", "、"))
        line = GROUPED.sub(lambda match: match.group().replace(",", ""), line)
        tokens = [(m.start(), m.lastgroup, m.group()) for m in PATTERNS.finditer(line)]
        for pattern in (DEADLINE, CLOCK):
            tokens.extend((m.start(), "deadline", m.group()) for m in pattern.finditer(line))
        for kind, pattern in (
            ("period", PERIOD), ("threshold", THRESHOLD), ("from_price", FROM_PRICE), ("gift", GIFT),
        ):
            for match in pattern.finditer(line):
                # Keep the relationship between paid and gifted quantities in one token.
                value = "/".join(group for group in match.groups() if group is not None)
                if kind == "period":
                    value = PERIOD_NAMES.get(value, value)
                start = match.start(match.lastindex) if kind in ("threshold", "from_price") else match.start()
                tokens.append((start, kind, value))
        for _, kind, value in sorted(tokens):
            found = re.sub(r"\s+", "", value).casefold()
            if kind == "condition" and found == "免收費":
                found = "免費"
            matches.append(((kind, found), line_number))
    return matches


def names(copy):
    """Return (model name, line number), ignoring case and spacing."""
    return [(re.sub(r"\s+", "", m.group()).casefold(), number)
            for number, line in enumerate(copy.splitlines(), start=1)
            for m in MODEL.finditer(re.sub(r"[ \t]+", " ", normalize("NFKC", line)))
            if re.search(r"[0-9]", m.group())]


def risks(copy):
    return [(re.sub(r"\s+", "", m.group()).casefold(), number)
            for number, line in enumerate(copy.splitlines(), start=1)
            for m in RISK.finditer(normalize("NFKC", line))]


def added(before, after):
    """Lines of entries in after that before does not account for."""
    left = Counter(key for key, _ in before)
    lines = []
    for key, number in after:
        if left[key]:
            left[key] -= 1
        else:
            lines.append(number)
    return list(dict.fromkeys(lines))


def wording(draft):
    """Yield possible wording problems in the draft alone."""
    for number, line in enumerate(draft.splitlines(), start=1):
        if any(simplified(char) for char in line):
            yield f"改稿第 {number} 行，可能有簡體字。"
        if WORDING.search(line):
            yield f"改稿第 {number} 行，可能有非香港慣用詞。"


def changes(original, draft):
    original_facts, draft_facts = facts(original), facts(draft)
    comparison = SequenceMatcher(
        a=[key for key, _ in original_facts],
        b=[key for key, _ in draft_facts],
        autojunk=False,
    )
    for operation, first, last, other_first, other_last in comparison.get_opcodes():
        if operation == "equal":
            continue
        for side, entries in (
            ("原文", original_facts[first:last]),
            ("改稿", draft_facts[other_first:other_last]),
        ):
            for kind, line_number in dict.fromkeys((kind, line) for (kind, _), line in entries):
                yield f"{side}第 {line_number} 行，{LABELS[kind]}可能有變。"
    before, after = names(original), names(draft)
    for side, lines in (("原文", added(after, before)), ("改稿", added(before, after))):
        for number in lines:
            yield f"{side}第 {number} 行，型號或英文名稱連數字可能有變。"
    for number in added(risks(original), risks(draft)):
        yield f"改稿第 {number} 行，新增高風險字眼，要有根據先可以用。"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original", type=Path)
    parser.add_argument("draft", type=Path)
    args = parser.parse_args()
    try:
        original = args.original.read_text(encoding="utf-8-sig")
        draft = args.draft.read_text(encoding="utf-8-sig")
    except (OSError, UnicodeError):
        print("未能讀取原文或改稿。請檢查檔案可讀，並使用 UTF-8。", file=sys.stderr)
        return 2

    warnings = [*changes(original, draft), *wording(draft)]
    for warning in warnings:
        print(warning)
    if not warnings:
        print("規則未發現改動，請繼續逐項核對原文。")
    return int(bool(warnings))


if __name__ == "__main__":
    sys.exit(main())
