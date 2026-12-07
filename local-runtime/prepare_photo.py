#!/usr/bin/env python3
"""Turn one photo into the JPEG the image service takes: upright, small, optionally cropped."""
from __future__ import annotations

import io
import json
from pathlib import Path
import stat
import sys
import warnings

from PIL import Image, ImageOps

INPUT_LIMIT = 16 * 1024
SOURCE_BYTES = 64 * 1024 * 1024
OUTPUT_BYTES = 1_500_000
MAX_PIXELS = 120_000_000
MAX_SIDE = 2048
QUALITIES = (92, 85, 75, 60)
# A phone's JPEG with a second picture inside (depth, motion) opens as MPO.
FORMATS = {"JPEG", "MPO", "PNG", "WEBP"}
HEIC_BRANDS = {b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"mif1", b"msf1"}

# Pillow's own warning starts below the photos current phones take.
Image.MAX_IMAGE_PIXELS = MAX_PIXELS


class PhotoError(ValueError):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


def bad_request():
    return PhotoError("photo_request", "사진 요청을 확인하세요.")


def request_parts(data):
    if not isinstance(data, dict) or not {"source", "destination"} <= set(data) <= {"source", "destination", "crop"}:
        raise bad_request()
    source, destination, crop = data["source"], data["destination"], data.get("crop")
    if (not isinstance(source, str) or not isinstance(destination, str) or
            "\x00" in source or "\x00" in destination):
        raise bad_request()
    source, destination = Path(source), Path(destination)
    if not source.is_absolute() or not destination.is_absolute() or destination.suffix != ".jpg":
        raise bad_request()
    if crop is not None:
        if not isinstance(crop, dict) or set(crop) != {"x", "y", "width", "height"}:
            raise bad_request()
        crop = tuple(crop[key] for key in ("x", "y", "width", "height"))
        if any(type(value) is not int for value in crop) or min(crop[:2]) < 0 or min(crop[2:]) < 1:
            raise bad_request()
    info = source.stat()
    if not stat.S_ISREG(info.st_mode) or info.st_size <= 0:
        raise PhotoError("photo_invalid", "열 수 없는 사진입니다. 다른 사진을 올려 주세요.")
    if info.st_size > SOURCE_BYTES:
        raise PhotoError("photo_limit", "사진이 너무 큽니다. 64MB 이하로 올려 주세요.")
    return source, destination, crop


def is_heic(source):
    with source.open("rb") as file:
        head = file.read(12)
    return head[4:8] == b"ftyp" and head[8:12] in HEIC_BRANDS


def open_photo(source):
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        try:
            with Image.open(source) as opened:
                if opened.format not in FORMATS:
                    raise PhotoError("photo_invalid", "JPG나 PNG로 올려 주세요.")
                # Decodes a large JPEG at a fraction of its size; other formats ignore it.
                opened.draft("RGB", (MAX_SIDE, MAX_SIDE))
                opened.load()
                image = ImageOps.exif_transpose(opened)
                if "A" in image.getbands() or "transparency" in image.info:
                    layer = image.convert("RGBA")
                    image = Image.new("RGB", layer.size, "white")
                    image.paste(layer, mask=layer.getchannel("A"))
                # A fresh pixel container leaves EXIF, location and other metadata behind.
                clean = Image.new("RGB", image.size)
                clean.paste(image.convert("RGB"))
                return clean
        except (Image.DecompressionBombWarning, Image.DecompressionBombError) as exc:
            raise PhotoError("photo_limit", "사진이 너무 큽니다. 크기를 줄여 올려 주세요.") from exc
        except (OSError, SyntaxError, ValueError) as exc:
            if isinstance(exc, PhotoError):
                raise
            raise PhotoError("photo_invalid", "열 수 없는 사진입니다. 다른 사진을 올려 주세요.") from exc


def encode(image):
    """The JPEG bytes within the limit, at the best quality that fits."""
    while True:
        for quality in QUALITIES:
            output = io.BytesIO()
            image.save(output, format="JPEG", quality=quality)
            if output.tell() <= OUTPUT_BYTES:
                return image, output.getvalue()
        image = image.resize((max(1, image.width * 3 // 4), max(1, image.height * 3 // 4)), Image.Resampling.LANCZOS)


def prepare_request(data):
    source, destination, crop = request_parts(data)
    if is_heic(source):
        raise PhotoError("photo_heic", "HEIC 사진은 쓸 수 없습니다. JPG나 PNG로 올려 주세요.")
    image = open_photo(source)
    if crop:
        x, y, width, height = crop
        if x + width > image.width or y + height > image.height:
            raise bad_request()
        image = image.crop((x, y, x + width, y + height))
    image.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
    image, raw = encode(image)
    with destination.open("xb") as output:
        output.write(raw)
    return {"width": image.width, "height": image.height}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        raw = sys.stdin.buffer.read(INPUT_LIMIT + 1)
        if not raw or len(raw) > INPUT_LIMIT:
            raise bad_request()
        result = {"ok": True, **prepare_request(json.loads(raw))}
    except PhotoError as exc:
        result = {"ok": False, "error": {"code": exc.code, "message": str(exc)}}
    except Exception:
        result = {"ok": False, "error": {"code": "photo_failed", "message": "사진을 준비하지 못했습니다. 다른 사진을 올려 주세요."}}
    print(json.dumps(result, ensure_ascii=False), flush=True)
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
