import pytest

from sakini_worker.safety import find_contact_info, find_contact_info_in_messages


@pytest.mark.parametrize(
    ("text", "kind"),
    [
        ("電話は090-1234-5678です", "phone"),
        ("０９０１２３４５６７８に連絡して", "phone"),
        ("03-1234-5678", "phone"),
        ("+81 90 1234 5678", "phone"),
        ("メールは sakura@example.com で", "email"),
        ("ＬＩＮＥ ＩＤ：sakura_88", "sns"),
        ("インスタは @sakura.design だよ", "sns"),
        ("https://example.com/profile を見て", "url"),
    ],
)
def test_detects_contact_info(text: str, kind: str) -> None:
    assert kind in find_contact_info(text)


@pytest.mark.parametrize(
    "text",
    [
        "はじめまして。よろしくお願いします。",
        "2〜3年以内に結婚したいと考えています。",
        "28歳から40歳くらいの方がいいです。",
        "休日は12時くらいまで寝ています😊",
    ],
)
def test_ignores_ordinary_conversation(text: str) -> None:
    assert find_contact_info(text) == []


def test_collects_kinds_across_messages() -> None:
    kinds = find_contact_info_in_messages(["こんにちは", "a@b.jp", "090-0000-0000"])
    assert kinds == ["email", "phone"]
