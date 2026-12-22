"""CI の脆弱性の検査で見送っているものが、使い方の上で当たらないままかを見張る（設計判断 68）。"""

from __future__ import annotations

from pathlib import Path

WORKER = Path(__file__).resolve().parents[1]


def test_worker_does_not_use_pillow_imagemath() -> None:
    """CVE-2026-137940：Pillow の ImageMath の割り算で落ちる。使わない間だけ、見送ってよい。

    使う必要が出たら、直った版の Pillow に上げて、ci.yml の --ignore-vuln を消してから使う。
    """
    files = [path for folder in ("src", "evals") for path in (WORKER / folder).rglob("*.py")]
    assert files
    users = [
        str(path.relative_to(WORKER))
        for path in files
        if ".venv" not in path.parts and "ImageMath" in path.read_text(encoding="utf-8")
    ]
    assert users == []
