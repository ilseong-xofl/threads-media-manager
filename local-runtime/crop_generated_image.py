#!/usr/bin/env python3
"""Crop 1px off each edge of one generated image and save a clean high-quality JPEG."""
from __future__ import annotations

import io
import json
from pathlib import Path
import stat
import sys
import warnings

from PIL import Image, ImageOps

INPUT_LIMIT = 16 * 1024
IMAGE_BYTES = 64 * 1024 * 1024
MAX_SIDE = 8192
MAX_PIXELS = 40_000_000
BORDER = 1
JPEG_QUALITY = 95
JPEG_SUBSAMPLING = 0
SOURCE_SUFFIXES = {".png", ".jpg", ".jpeg"}
FORMATS = {"PNG", "JPEG", "MPO"}

Image.MAX_IMAGE_PIXELS = MAX_PIXELS


class CropError(ValueError):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


def bad_request():
    return CropError("crop_request", "이미지 크롭 요청을 확인하세요.")


class BoundedOutput(io.BytesIO):
    def write(self, value):
        if self.tell() + len(value) > IMAGE_BYTES:
            raise CropError("crop_image_limit", "크롭 결과가 64MiB를 초과합니다.")
        return super().write(value)


def dimensions(image):
    width, height = image.size
    if not 0 < width <= MAX_SIDE or not 0 < height <= MAX_SIDE or width * height > MAX_PIXELS:
        raise CropError("crop_image_limit", "이미지는 한 변 8192픽셀, 전체 4천만 픽셀 이하여야 합니다.")


def request_paths(data):
    if not isinstance(data, dict) or set(data) != {"source", "destination"}:
        raise bad_request()
    source, destination = data["source"], data["destination"]
    if (not isinstance(source, str) or not isinstance(destination, str) or
            "\x00" in source or "\x00" in destination):
        raise bad_request()
    source, destination = Path(source), Path(destination)
    if (not source.is_absolute() or not destination.is_absolute() or
            source.suffix.lower() not in SOURCE_SUFFIXES or destination.suffix != ".jpg" or
            source.parent != destination.parent or source == destination):
        raise bad_request()
    try:
        info = source.lstat()
    except OSError as exc:
        raise CropError("crop_invalid_image", "생성된 이미지를 읽을 수 없습니다.") from exc
    if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= IMAGE_BYTES:
        raise CropError("crop_invalid_image", "생성된 이미지를 읽을 수 없습니다.")
    return source, destination


def crop_request(data):
    source, destination = request_paths(data)
    with source.open("rb") as handle:
        raw = handle.read(IMAGE_BYTES + 1)
    if not raw or len(raw) > IMAGE_BYTES:
        raise CropError("crop_invalid_image", "생성된 이미지를 읽을 수 없습니다.")
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        try:
            with Image.open(io.BytesIO(raw)) as verified:
                if verified.format not in FORMATS:
                    raise CropError("crop_invalid_image", "생성된 이미지를 읽을 수 없습니다.")
                dimensions(verified)
                verified.verify()
            with Image.open(io.BytesIO(raw)) as opened:
                if opened.format not in FORMATS:
                    raise CropError("crop_invalid_image", "생성된 이미지를 읽을 수 없습니다.")
                dimensions(opened)
                opened.load()
                image = ImageOps.exif_transpose(opened)
                dimensions(image)
                if image.width <= BORDER * 2 or image.height <= BORDER * 2:
                    raise CropError("crop_too_small", "생성된 이미지 크기가 너무 작아 자를 수 없습니다.")
                cropped = image.crop((BORDER, BORDER, image.width - BORDER, image.height - BORDER))
                if "A" in cropped.getbands() or "transparency" in cropped.info:
                    layer = cropped.convert("RGBA")
                    flattened = Image.new("RGB", layer.size, "white")
                    flattened.paste(layer, mask=layer.getchannel("A"))
                    cropped = flattened
                # A fresh RGB pixel container strips EXIF, C2PA, text chunks, profiles, and external metadata.
                normalized = Image.new("RGB", cropped.size)
                normalized.paste(cropped.convert("RGB"))
                output = BoundedOutput()
                normalized.save(output, format="JPEG", quality=JPEG_QUALITY, subsampling=JPEG_SUBSAMPLING)
                encoded = output.getvalue()
        except (Image.DecompressionBombWarning, Image.DecompressionBombError) as exc:
            raise CropError("crop_image_limit", "이미지 픽셀 제한을 초과했습니다.") from exc
        except (OSError, SyntaxError, ValueError) as exc:
            if isinstance(exc, CropError):
                raise
            raise CropError("crop_invalid_image", "생성된 이미지를 정상적으로 읽을 수 없습니다.") from exc
    created = False
    try:
        with destination.open("xb") as target:
            created = True
            target.write(encoded)
    except BaseException:
        if created:
            destination.unlink(missing_ok=True)
        raise


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        raw = sys.stdin.buffer.read(INPUT_LIMIT + 1)
        if not raw or len(raw) > INPUT_LIMIT:
            raise bad_request()
        crop_request(json.loads(raw))
        result = {"ok": True}
    except CropError as exc:
        result = {"ok": False, "error": {"code": exc.code, "message": str(exc)}}
    except Exception:
        result = {"ok": False, "error": {"code": "crop_failed",
                                         "message": "생성된 이미지를 크롭하지 못했습니다. 잠시 후 시도해 주세요."}}
    print(json.dumps(result, ensure_ascii=False, allow_nan=False), flush=True)
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
