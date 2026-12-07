"""Photos for the image service become small upright JPEGs through the app's own Pillow."""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "local-runtime"))
import prepare_photo as photo

WORKER = Path(__file__).resolve().parents[1] / "local-runtime" / "prepare_photo.py"


class PreparePhotoTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="tmm-photo-")
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name).resolve()
        self.source = self.directory / "사진.jpg"
        self.destination = self.directory / "out.jpg"

    def prepare(self, **extra):
        return photo.prepare_request({"source": str(self.source), "destination": str(self.destination), **extra})

    def prepared(self):
        raw = self.destination.read_bytes()
        self.assertLessEqual(len(raw), photo.OUTPUT_BYTES)
        image = Image.open(io.BytesIO(raw))
        self.assertEqual((image.format, image.mode), ("JPEG", "RGB"))
        return image

    def refused(self, code, **extra):
        with self.assertRaises(photo.PhotoError) as caught:
            self.prepare(**extra)
        self.assertEqual(caught.exception.code, code)
        self.assertFalse(self.destination.exists())
        return str(caught.exception)

    def test_rotated_photo_comes_out_upright_without_its_metadata(self):
        image = Image.new("RGB", (80, 40), "red")
        image.paste("blue", (40, 0, 80, 40))
        exif = Image.Exif()
        exif[0x0112] = 6
        exif[0x010F] = "PhoneMaker"
        image.save(self.source, format="JPEG", quality=95, exif=exif.tobytes())
        self.assertEqual(self.prepare(), {"width": 40, "height": 80})
        result = self.prepared()
        self.assertEqual(result.size, (40, 80))
        self.assertNotIn("exif", result.info)
        self.assertGreater(result.getpixel((20, 10))[0], 200)
        self.assertGreater(result.getpixel((20, 70))[2], 200)

    def test_large_photo_is_reduced_to_the_side_limit(self):
        Image.new("RGB", (4000, 3000), "green").save(self.source, format="JPEG")
        self.assertEqual(self.prepare(), {"width": 2048, "height": 1536})
        self.assertEqual(self.prepared().size, (2048, 1536))

    def test_a_photo_full_of_detail_still_fits_the_byte_limit(self):
        Image.frombytes("RGB", (2000, 2000), os.urandom(2000 * 2000 * 3)).save(self.source, format="PNG")
        self.prepare()
        self.prepared()

    def test_crop_keeps_only_the_chosen_part(self):
        image = Image.new("RGB", (640, 480), "red")
        image.paste("blue", (320, 0, 640, 480))
        image.save(self.source, format="PNG")
        self.assertEqual(self.prepare(crop={"x": 370, "y": 0, "width": 270, "height": 480}), {"width": 270, "height": 480})
        self.assertGreater(self.prepared().getpixel((5, 240))[2], 200)

    def test_crop_outside_the_photo_is_refused(self):
        Image.new("RGB", (64, 48)).save(self.source, format="PNG")
        for crop in ({"x": 40, "y": 0, "width": 25, "height": 48}, {"x": -1, "y": 0, "width": 9, "height": 9},
                     {"x": 0, "y": 0, "width": 0, "height": 9}, {"x": 0.5, "y": 0, "width": 9, "height": 9}, {"x": 0}):
            self.refused("photo_request", crop=crop)

    def test_transparent_parts_become_white(self):
        Image.new("RGBA", (40, 40), (0, 0, 0, 0)).save(self.source, format="PNG")
        self.prepare()
        self.assertEqual(self.prepared().getpixel((20, 20)), (255, 255, 255))

    def test_heic_is_refused_whatever_its_name(self):
        self.source.write_bytes(b"\x00\x00\x00\x18ftypheic" + b"\x00" * 64)
        self.assertIn("JPG나 PNG로 올려 주세요.", self.refused("photo_heic"))

    def test_files_that_are_no_photo_are_refused(self):
        self.source.write_bytes(b"not a photo")
        self.refused("photo_invalid")
        Image.new("RGB", (4, 4)).save(self.source, format="GIF")
        self.refused("photo_invalid")

    def test_pixel_limit_is_checked_before_decoding(self):
        Image.new("RGB", (40, 40)).save(self.source, format="PNG")
        with patch.object(Image, "MAX_IMAGE_PIXELS", 1599):
            self.refused("photo_limit")

    def test_worker_answers_in_json_and_never_replaces_a_file(self):
        Image.new("RGB", (30, 20)).save(self.source, format="JPEG")
        request = json.dumps({"source": str(self.source), "destination": str(self.destination)}).encode()
        run = lambda: subprocess.run([sys.executable, "-I", "-B", str(WORKER)], input=request, capture_output=True)
        first = run()
        self.assertEqual((first.returncode, json.loads(first.stdout)), (0, {"ok": True, "width": 30, "height": 20}))
        before = self.destination.read_bytes()
        second = run()
        self.assertEqual((second.returncode, json.loads(second.stdout)["error"]["code"]), (1, "photo_failed"))
        self.assertEqual(self.destination.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
