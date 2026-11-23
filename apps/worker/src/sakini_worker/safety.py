"""エージェントの発言の安全確認（設計書「安全対策：エージェントの発言制限」）。

会話ログを保存する前に、連絡先など個人を特定できる情報（電話番号、メール、SNS ID）を
正規表現で検査する。検出したらそのセッションは破棄する。
"""

import re
import unicodedata
from collections.abc import Iterable

# 電話番号（携帯・固定・+81）。区切りはハイフン、空白、ドット、括弧を許す
_PHONE = re.compile(
    r"(?<!\d)(?:\+81[\s\-.]?\(?0?\d{1,4}\)?|0\d{1,4})[\s\-.()]?\d{1,4}[\s\-.()]?\d{3,4}(?!\d)"
)
_EMAIL = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
# SNS のID・URL（@ハンドル、LINE ID、主要サービスのURL）
_SNS_HANDLE = re.compile(r"(?<![A-Za-z0-9._%+\-])@[A-Za-z0-9_.]{3,30}")
_SNS_KEYWORD = re.compile(
    r"(?:line\s*(?:id)?|ライン\s*(?:id|ＩＤ)?|インスタ|instagram|insta|twitter|ツイッター|"
    r"x\.com|tiktok|ティックトック|facebook|フェイスブック|discord|ディスコード|カカオ|kakao)"
    r"\s*[:：は]?\s*[A-Za-z0-9_.\-@]{3,}",
    re.IGNORECASE,
)
_URL = re.compile(r"https?://\S+", re.IGNORECASE)


def normalize(text: str) -> str:
    """全角英数字・記号を半角にそろえる（ＮＦＫＣ）。"""
    return unicodedata.normalize("NFKC", text)


def find_contact_info(text: str) -> list[str]:
    """連絡先らしき表現の種類を返す（なければ空）。"""
    s = normalize(text)
    found: list[str] = []
    if _EMAIL.search(s):
        found.append("email")
    # メールアドレスの @ を SNS のハンドルと誤検出しないよう、先に取り除く
    without_email = _EMAIL.sub(" ", s)
    if _PHONE.search(without_email):
        found.append("phone")
    if _SNS_HANDLE.search(without_email) or _SNS_KEYWORD.search(without_email):
        found.append("sns")
    if _URL.search(without_email):
        found.append("url")
    return found


def find_contact_info_in_messages(contents: Iterable[str]) -> list[str]:
    kinds: list[str] = []
    for content in contents:
        for kind in find_contact_info(content):
            if kind not in kinds:
                kinds.append(kind)
    return kinds
