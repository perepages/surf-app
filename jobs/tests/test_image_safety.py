"""Untrusted cam images: only real JPEG/PNG/WebP from Windy over https reach Pillow or storage.

python -m unittest jobs.tests.test_image_safety
(The Pillow parts are skipped where Pillow isn't installed.)
"""
import io
import unittest

from jobs import collect_cam, images


class SniffTest(unittest.TestCase):
    def test_magic_bytes(self):
        self.assertEqual(images.sniff(b"\xff\xd8\xff\xe0rest"), "JPEG")
        self.assertEqual(images.sniff(b"\x89PNG\r\n\x1a\nrest"), "PNG")
        self.assertEqual(images.sniff(b"RIFF\x00\x00\x00\x00WEBPVP8 "), "WEBP")

    def test_other_files_refused(self):
        for data in (b"8BPS\x00\x01", b"II*\x00", b"SIMPLE  =    T", b"GIF89a", b"<svg>", b"",
                     b"%PDF-1.7", b"<html>"):
            self.assertIsNone(images.sniff(data), data)
            self.assertIsNone(images.to_webp(data), data)


class HostTest(unittest.TestCase):
    def test_allowed(self):
        self.assertTrue(collect_cam.image_host_ok("https://imgproxy.windy.com/_/preview/x.jpg?t=1"))

    def test_refused(self):
        for url in ("http://imgproxy.windy.com/x.jpg",            # not https
                    "file:///etc/passwd",
                    "https://imgproxy.windy.com.evil.example/x.jpg",
                    "https://evilwindy.com/x.jpg",
                    "https://169.254.169.254/latest/meta-data/",
                    "ftp://imgproxy.windy.com/x.jpg"):
            self.assertFalse(collect_cam.image_host_ok(url), url)

    def test_opener_has_no_file_handler(self):
        with self.assertRaises(Exception):
            collect_cam.IMAGE_OPENER.open("file:///etc/hosts", timeout=1)

    def test_redirect_off_windy_refused(self):
        h = collect_cam._WindyOnlyRedirects()
        import urllib.error
        import urllib.request
        req = urllib.request.Request("https://imgproxy.windy.com/x.jpg")
        with self.assertRaises(urllib.error.URLError):
            h.redirect_request(req, None, 302, "Found", {}, "https://evil.example/x.jpg")


@unittest.skipUnless(images.pillow_available(), "Pillow not installed")
class PillowTest(unittest.TestCase):
    def encode(self, fmt: str, size=(40, 30)) -> bytes:
        from PIL import Image
        out = io.BytesIO()
        Image.new("RGB", size, (10, 120, 200)).save(out, fmt)
        return out.getvalue()

    def test_allowed_formats_convert(self):
        for fmt in ("JPEG", "PNG", "WEBP"):
            webp = images.to_webp(self.encode(fmt))
            self.assertIsNotNone(webp, fmt)
            self.assertEqual(images.sniff(webp), "WEBP")

    def test_other_formats_refused_even_if_pillow_reads_them(self):
        for fmt in ("TIFF", "BMP", "GIF", "PPM"):
            self.assertIsNone(images.to_webp(self.encode(fmt)), fmt)

    def test_disguised_file_refused(self):
        # JPEG magic bytes glued on a TIFF: sniff passes, but Pillow may only try JPEG/PNG/WEBP.
        self.assertIsNone(images.to_webp(b"\xff\xd8\xff" + self.encode("TIFF")))

    def test_too_many_pixels_refused(self):
        old = images.MAX_PIXELS
        images.MAX_PIXELS = 100
        try:
            self.assertIsNone(images.to_webp(self.encode("PNG", (20, 20))))
        finally:
            images.MAX_PIXELS = old


if __name__ == "__main__":
    unittest.main()
