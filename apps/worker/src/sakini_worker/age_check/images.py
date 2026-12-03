"""年齢確認の画像を、機械の確認に渡せる形にそろえる（設計判断 174）。

書類と自撮りは JPEG・PNG・WebP・HEIC・HEIF の10MBまでで届く（packages/shared/src/storage.ts）。
Rekognition は JPEG と PNG の5MBまでしか受けず、Claude は長い辺が1568pxを超えると縮めて読む。
そこで、写真の向き（EXIF）を直し、長い辺を1568pxまでに縮めた JPEG にそろえる
（メタデータは付けない）。
"""

from __future__ import annotations

import io

from PIL import Image, ImageOps, UnidentifiedImageError
from pillow_heif import register_heif_opener

register_heif_opener()

MAX_EDGE = 1568
MAX_BYTES = 5 * 1024 * 1024
# 広げる前にはじく画素の数。スマートフォンの写真（50MP ほど）は通し、
# 小さなファイルに詰めた巨大な画像でメモリが尽きて、同じ申請でタスクが落ち続けることを防ぐ
MAX_PIXELS = 60_000_000
_QUALITIES = (90, 80, 70)


class ImageUnreadable(ValueError):
    """画像として読めない（壊れている・対応していない形式・大きすぎる）。"""


def _decode(data: bytes) -> Image.Image:
    with Image.open(io.BytesIO(data)) as opened:
        # 開いた時点では大きさだけを読んでいる。画素を広げる前に、大きすぎる画像をはじく
        if opened.width * opened.height > MAX_PIXELS:
            raise ImageUnreadable("the image has too many pixels")
        # 向きを直す前に縮める（JPEG は縮めながら読むので、メモリを使わない）。枠が正方形なので、
        # 縮めてから向きを直しても大きさは同じ
        opened.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
        return ImageOps.exif_transpose(opened).convert("RGB")


def normalize_image(data: bytes) -> bytes:
    """向きを直して長い辺を MAX_EDGE までに縮めた、メタデータのない JPEG を返す。"""
    try:
        image = _decode(data)
    except ImageUnreadable:
        raise
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
        raise ImageUnreadable("the image could not be decoded") from exc
    for quality in _QUALITIES:
        buffer = io.BytesIO()
        image.save(buffer, format="JPEG", quality=quality, optimize=True)
        encoded = buffer.getvalue()
        if len(encoded) <= MAX_BYTES:
            return encoded
    raise ImageUnreadable("the image is too large even after resizing")
