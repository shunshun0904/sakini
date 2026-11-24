"""メールの送信（SMTP）。本番は Amazon SES（テストの抜け：Notion #66）。

本番の MAIL_SMTP_URL は、smtps://<ユーザー名>:<URL 用に符号化したパスワード>@<SES の SMTP>:465 の形
（docs/deployment.md の「メール（Amazon SES）」）。SES のパスワードには / や + や = が入ることが
あるため、元に戻して認証に使うことを確かめる。
実際の SMTP サーバーの代わりに、呼ばれた順番を記録するものを使う。
"""

import logging
import smtplib
from email.message import EmailMessage
from typing import Any, ClassVar

import pytest

from sakini_worker import notify
from sakini_worker.notify import SmtpNotifier

SES_URL = "smtps://AKIAEXAMPLE:p%2Fw%2Bd%3D@email-smtp.ap-northeast-1.amazonaws.com:465"
MAIL_FROM = "Sakini <no-reply@mail.sakini.example.jp>"


class FakeSmtp:
    """smtplib.SMTP / SMTP_SSL の代わり。呼ばれたことを calls に残す。"""

    calls: ClassVar[list[tuple[str, Any]]] = []
    fail_login: ClassVar[bool] = False

    def __init__(self, host: str, port: int, timeout: float) -> None:
        FakeSmtp.calls.append(("connect", (type(self).__name__, host, port, timeout)))

    def __enter__(self) -> "FakeSmtp":
        return self

    def __exit__(self, *_: object) -> None:
        FakeSmtp.calls.append(("quit", None))

    def starttls(self) -> None:
        FakeSmtp.calls.append(("starttls", None))

    def login(self, user: str, password: str) -> None:
        if FakeSmtp.fail_login:
            raise smtplib.SMTPAuthenticationError(535, b"Authentication Credentials Invalid")
        FakeSmtp.calls.append(("login", (user, password)))

    def send_message(self, message: EmailMessage) -> None:
        FakeSmtp.calls.append(("send", message))


class FakeSmtpSsl(FakeSmtp):
    pass


@pytest.fixture(autouse=True)
def fake_smtp(monkeypatch: pytest.MonkeyPatch) -> None:
    FakeSmtp.calls = []
    FakeSmtp.fail_login = False
    monkeypatch.setattr(notify.smtplib, "SMTP", FakeSmtp)
    monkeypatch.setattr(notify.smtplib, "SMTP_SSL", FakeSmtpSsl)


def steps() -> list[str]:
    return [name for name, _ in FakeSmtp.calls]


def test_ses_uses_implicit_tls_and_the_decoded_password() -> None:
    assert SmtpNotifier(SES_URL, MAIL_FROM).send("hiyori@example.com", "【Sakini】件名", "本文")

    assert FakeSmtp.calls[0] == (
        "connect",
        ("FakeSmtpSsl", "email-smtp.ap-northeast-1.amazonaws.com", 465, 15),
    )
    assert steps() == ["connect", "login", "send", "quit"]
    assert ("login", ("AKIAEXAMPLE", "p/w+d=")) in FakeSmtp.calls
    message = FakeSmtp.calls[2][1]
    assert message["To"] == "hiyori@example.com"
    assert message["Subject"] == "【Sakini】件名"
    # 送り元の表示名とアドレス（SES で確認したドメインのアドレス）
    assert message["From"].addresses[0].display_name == "Sakini"
    assert message["From"].addresses[0].addr_spec == "no-reply@mail.sakini.example.jp"


def test_port_587_upgrades_to_tls_before_logging_in() -> None:
    url = "smtp://AKIAEXAMPLE:secret@email-smtp.ap-northeast-1.amazonaws.com:587"
    assert SmtpNotifier(url, MAIL_FROM).send("a@example.com", "件名", "本文")
    assert FakeSmtp.calls[0][1][0] == "FakeSmtp"
    assert steps() == ["connect", "starttls", "login", "send", "quit"]


def test_local_mailpit_sends_without_tls_or_login() -> None:
    assert SmtpNotifier("smtp://127.0.0.1:54325", MAIL_FROM).send("a@example.com", "件名", "本文")
    assert steps() == ["connect", "send", "quit"]


def test_a_rejected_login_returns_false_without_logging_the_address(
    caplog: pytest.LogCaptureFixture,
) -> None:
    FakeSmtp.fail_login = True
    with caplog.at_level(logging.ERROR):
        assert not SmtpNotifier(SES_URL, MAIL_FROM).send("secret-user@example.com", "件名", "本文")
    assert "件名" in caplog.text
    assert "secret-user@example.com" not in caplog.text
