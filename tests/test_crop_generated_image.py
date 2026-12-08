"""Generated post images lose 1px on each edge and become clean high-quality JPEGs."""
import io
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zlib

from PIL import Image, PngImagePlugin

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "local-runtime"))
import crop_generated_image as crop

WORKER = Path(__file__).resolve().parents[1] / "local-runtime" / "crop_generated_image.py"


def add_png_chunk(png_bytes: bytes, chunk_type: bytes, data: bytes) -> bytes:
    """Insert an ancillary chunk right before IEND, such as a synthetic C2PA caBX chunk."""
    iend_index = png_bytes.rfind(b"\x00\x00\x00\x00IEND")
    assert iend_index != -1
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    chunk = struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)
    return png_bytes[:iend_index] + chunk + png_bytes[iend_index:]


def add_jpeg_app11(jpeg_bytes: bytes, payload: bytes) -> bytes:
    """Insert a synthetic APP11 (JUMBF/C2PA) marker right after SOI."""
    assert jpeg_bytes.startswith(b"\xff\xd8")
    segment = b"\xff\xeb" + struct.pack(">H", len(payload) + 2) + payload
    return jpeg_bytes[:2] + segment + jpeg_bytes[2:]


def bordered_image(width: int, height: int, mode: str = "RGB"):
    border = (255, 0, 0, 255) if mode == "RGBA" else (255, 0, 0)
    inner = (10, 20, 30, 255) if mode == "RGBA" else (10, 20, 30)
    image = Image.new(mode, (width, height), border)
    for y in range(1, height - 1):
        for x in range(1, width - 1):
            image.putpixel((x, y), inner)
    return image, inner


class CropGeneratedImageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="tmm-crop-gen-")
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name).resolve()
        self.source = self.directory / "source.png"
        self.destination = self.directory / "cropped.jpg"

    def request(self, source=None, destination=None):
        return {
            "source": str(source or self.source),
            "destination": str(destination or self.destination),
        }

    def cropped(self, path=None):
        target = path or self.destination
        raw = target.read_bytes()
        self.assertTrue(raw.startswith(b"\xff\xd8\xff"))
        image = Image.open(io.BytesIO(raw))
        self.assertEqual((image.format, image.mode), ("JPEG", "RGB"))
        # 4:4:4 (subsampling=0) keeps every sampling factor at 1x1.
        self.assertTrue(all(h == 1 and v == 1 for _, h, v, _ in image.layer))
        return image, raw

    def test_crops_one_pixel_from_each_edge_of_png_into_clean_jpeg(self):
        image, inner = bordered_image(12, 16)
        meta = PngImagePlugin.PngInfo()
        meta.add_text("Software", "Codex")
        meta.add_itxt("Description", "synthetic")
        exif = Image.Exif()
        exif[0x010F] = "CameraMaker"
        buf = io.BytesIO()
        image.save(buf, format="PNG", pnginfo=meta, exif=exif.tobytes())
        raw_with_c2pa = add_png_chunk(buf.getvalue(), b"caBX", b"c2pa-manifest-bytes")
        self.source.write_bytes(raw_with_c2pa)

        crop.crop_request(self.request())

        result, out_bytes = self.cropped()
        self.assertEqual(result.size, (10, 14))
        for point in ((0, 0), (9, 13), (5, 7)):
            for actual, expected in zip(result.getpixel(point), inner):
                self.assertLessEqual(abs(actual - expected), 5)
        self.assertNotIn("exif", result.info)
        self.assertNotIn(b"caBX", out_bytes)
        self.assertNotIn(b"c2pa-manifest-bytes", out_bytes)
        self.assertNotIn(b"Codex", out_bytes)
        self.assertNotIn(b"CameraMaker", out_bytes)

    def test_crops_jpeg_source_into_high_quality_jpeg_without_metadata(self):
        jpeg_source = self.directory / "api.jpg"
        image, inner = bordered_image(20, 30)
        exif = Image.Exif()
        exif[0x0112] = 6
        exif[0x010F] = "OpenAI"
        buf = io.BytesIO()
        image.save(buf, format="JPEG", quality=100, subsampling=0, exif=exif.tobytes())
        jpeg_source.write_bytes(add_jpeg_app11(buf.getvalue(), b"JPc2pa-manifest-bytes"))

        crop.crop_request(self.request(source=jpeg_source))

        result, out_bytes = self.cropped()
        # Orientation 6 rotates 20x30 to 30x20 before cropping 1px on each edge.
        self.assertEqual(result.size, (28, 18))
        self.assertNotIn("exif", result.info)
        self.assertNotIn("APP11", result.app)
        self.assertNotIn(b"OpenAI", out_bytes)
        self.assertNotIn(b"c2pa-manifest-bytes", out_bytes)
        center = result.getpixel((14, 9))
        for actual, expected in zip(center, inner):
            self.assertLessEqual(abs(actual - expected), 5)

    def test_flattens_transparent_png_onto_white(self):
        image = Image.new("RGBA", (10, 12), (255, 0, 0, 255))
        for y in range(1, 11):
            for x in range(1, 9):
                image.putpixel((x, y), (0, 0, 0, 0))
        image.save(self.source, format="PNG")

        crop.crop_request(self.request())

        result, _ = self.cropped()
        self.assertEqual(result.size, (8, 10))
        self.assertEqual(result.getpixel((4, 5)), (255, 255, 255))

    def test_rejects_images_too_small_to_crop(self):
        for size in ((2, 10), (10, 2), (2, 2), (1, 1)):
            with self.subTest(size=size):
                Image.new("RGB", size, "white").save(self.source, format="PNG")
                with self.assertRaises(crop.CropError) as caught:
                    crop.crop_request(self.request())
                self.assertEqual(caught.exception.code, "crop_too_small")
                self.assertFalse(self.destination.exists())

    def test_rejects_unsupported_or_corrupt_content(self):
        Image.new("RGB", (10, 10)).save(self.source, format="GIF")
        with self.assertRaises(crop.CropError) as caught:
            crop.crop_request(self.request())
        self.assertEqual(caught.exception.code, "crop_invalid_image")
        self.assertFalse(self.destination.exists())

        self.source.write_bytes(b"not an image")
        with self.assertRaises(crop.CropError) as caught:
            crop.crop_request(self.request())
        self.assertEqual(caught.exception.code, "crop_invalid_image")
        self.assertFalse(self.destination.exists())

    def test_checks_pixel_limit_before_decoding(self):
        Image.new("RGB", (20, 20)).save(self.source, format="PNG")
        with patch.object(crop, "MAX_PIXELS", 399):
            with self.assertRaises(crop.CropError) as caught:
                crop.crop_request(self.request())
        self.assertEqual(caught.exception.code, "crop_image_limit")
        self.assertFalse(self.destination.exists())

    def test_rejects_invalid_requests_and_paths(self):
        Image.new("RGB", (10, 10)).save(self.source, format="PNG")
        jpeg_source = self.directory / "source.jpg"
        Image.new("RGB", (10, 10)).save(jpeg_source, format="JPEG")
        other = Path(tempfile.mkdtemp(prefix="tmm-crop-other-"))
        self.addCleanup(lambda: other.rmdir())
        for bad in (
            {"source": str(self.source)},
            {**self.request(), "extra": 1},
            {"source": "source.png", "destination": "cropped.jpg"},
            {"source": str(self.source), "destination": str(self.directory / "cropped.png")},
            {"source": str(self.directory / "source.webp"), "destination": str(self.destination)},
            {"source": str(self.source), "destination": str(other / "cropped.jpg")},
            {"source": str(jpeg_source), "destination": str(jpeg_source)},
        ):
            with self.subTest(bad=bad), self.assertRaises(crop.CropError) as caught:
                crop.crop_request(bad)
            self.assertEqual(caught.exception.code, "crop_request")
        self.assertFalse(self.destination.exists())

    def run_worker(self, payload):
        completed = subprocess.run(
            [sys.executable, "-I", "-B", str(WORKER)],
            input=json.dumps(payload).encode("utf-8"),
            capture_output=True,
            timeout=60,
            check=False,
        )
        return completed.returncode, json.loads(completed.stdout.decode("utf-8"))

    def test_worker_reports_json_and_never_overwrites_destination(self):
        image, inner = bordered_image(10, 8)
        image.save(self.source, format="PNG")
        self.assertEqual(self.run_worker(self.request()), (0, {"ok": True}))
        result, _ = self.cropped()
        self.assertEqual(result.size, (8, 6))
        for actual, expected in zip(result.getpixel((4, 3)), inner):
            self.assertLessEqual(abs(actual - expected), 5)
        before = self.destination.read_bytes()
        status, body = self.run_worker(self.request())
        self.assertEqual(status, 1)
        self.assertFalse(body["ok"])
        self.assertEqual(body["error"]["code"], "crop_failed")
        self.assertEqual(self.destination.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
