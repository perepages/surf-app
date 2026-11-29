"""Cam snapshots -> WebP of at most MAX_WEBP_BYTES.

Uses Pillow, which this project installs ONLY in GitHub Actions (jobs/requirements-images.txt;
never add it to jobs/requirements.txt). Without Pillow, or if anything goes wrong, `to_webp`
returns None and the caller skips the snapshot: downloaded images are untrusted, so only a
re-encoded copy is ever stored (docs/SECURITY.md section 3).

Security: only JPEG, PNG and WebP are accepted, checked twice: by the file's first bytes
(`sniff`) and by telling Pillow to try only those decoders (`formats=`), so a file pretending to
be an image can't reach Pillow's PSD/TIFF/FITS/font parsers. Images above MAX_PIXELS are
refused before decoding (decompression bombs).

Steps: shrink to MAX_WIDTH; quality 80, 70, 60, 50; if still too big, shrink to the size that
should fit and try again (never below MIN_WIDTH). Measured 2026-11-26: Windy previews 9-20 KB
JPEG -> 5-16 KB WebP; a 2.2 MB 12 MP photo -> 94 KB in ~5 s.
"""
from __future__ import annotations

import io

MAX_WEBP_BYTES = 100 * 1024
QUALITIES = (80, 70, 60, 50)
MIN_WIDTH = 320
# Wider frames (e.g. 2452 px city cams) are first shrunk to this: plenty for counting people.
MAX_WIDTH = 1600
# The biggest cam frames seen are ~5 MP (2452 x 2056); anything far above that is refused.
MAX_PIXELS = 40_000_000
ALLOWED = ("JPEG", "PNG", "WEBP")


def sniff(data: bytes) -> str | None:
    """'JPEG' / 'PNG' / 'WEBP' from the file's magic bytes, else None (whatever the server said)."""
    if data[:3] == b"\xff\xd8\xff":
        return "JPEG"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "PNG"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "WEBP"
    return None


def pillow_available() -> bool:
    try:
        import PIL  # noqa: F401
        return True
    except ImportError:
        return False


def to_webp(data: bytes, max_bytes: int = MAX_WEBP_BYTES) -> bytes | None:
    """The image as WebP (<= max_bytes), or None if Pillow is missing, the file isn't a real
    JPEG/PNG/WebP, it's too big, or anything else goes wrong."""
    if sniff(data) is None:
        return None
    try:
        from PIL import Image, ImageOps
    except ImportError:
        return None
    try:
        with Image.open(io.BytesIO(data), formats=ALLOWED) as src:
            if src.width * src.height > MAX_PIXELS:
                return None
            img = ImageOps.exif_transpose(src).convert("RGB")  # drops EXIF/GPS too
        if img.width > MAX_WIDTH:
            img = img.resize((MAX_WIDTH, round(img.height * MAX_WIDTH / img.width)), Image.LANCZOS)
        for _ in range(4):
            size = 0
            for quality in QUALITIES:
                out = io.BytesIO()
                img.save(out, "WEBP", quality=quality, method=4)
                size = out.tell()
                if size <= max_bytes:
                    return out.getvalue()
            # Still too big at the lowest quality: shrink so the area fits (bytes ~ pixels), -10%.
            scale = min(0.9, (max_bytes / size) ** 0.5 * 0.9)
            if img.width * scale < MIN_WIDTH:
                return None
            img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
        return None
    except Exception:
        return None
