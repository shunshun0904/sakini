"""通知メール（AIマッチングのお知らせ、運営への警告）。

Next.js と同じく SMTP に送り、console ならログに出す。
"""

from __future__ import annotations

import logging
import smtplib
from email.headerregistry import Address
from email.message import EmailMessage
from email.utils import parseaddr
from typing import Protocol
from urllib.parse import unquote, urlparse

from sakini_worker.config import Settings

logger = logging.getLogger("sakini_worker.notify")


class Notifier(Protocol):
    def send(self, to: str, subject: str, text: str) -> bool: ...


class ConsoleNotifier:
    def __init__(self) -> None:
        self.sent: list[tuple[str, str, str]] = []

    def send(self, to: str, subject: str, text: str) -> bool:
        logger.info("[mail] to=%s subject=%s\n%s", to, subject, text)
        self.sent.append((to, subject, text))
        return True


class SmtpNotifier:
    def __init__(self, smtp_url: str, mail_from: str) -> None:
        parsed = urlparse(smtp_url)
        self._host = parsed.hostname or "127.0.0.1"
        self._port = parsed.port or (465 if parsed.scheme == "smtps" else 587)
        self._ssl = parsed.scheme == "smtps"
        self._user = unquote(parsed.username) if parsed.username else None
        self._password = unquote(parsed.password) if parsed.password else None
        self._from = mail_from

    def send(self, to: str, subject: str, text: str) -> bool:
        message = EmailMessage()
        name, address = parseaddr(self._from)
        if name and "@" in address:
            username, domain = address.split("@", 1)
            message["From"] = Address(display_name=name, username=username, domain=domain)
        else:
            message["From"] = self._from
        message["To"] = to
        message["Subject"] = subject
        message.set_content(text)
        try:
            smtp_class = smtplib.SMTP_SSL if self._ssl else smtplib.SMTP
            with smtp_class(self._host, self._port, timeout=15) as smtp:
                if not self._ssl and self._port == 587:
                    smtp.starttls()
                if self._user and self._password:
                    smtp.login(self._user, self._password)
                smtp.send_message(message)
            return True
        except Exception:
            # 宛先（メールアドレス）はログに残さない（Sentry にも送られるため）
            logger.exception("failed to send mail (subject: %s)", subject)
            return False


def build_notifier(settings: Settings) -> Notifier:
    if settings.mail_transport == "smtp":
        return SmtpNotifier(settings.mail_smtp_url, settings.mail_from)
    return ConsoleNotifier()
