"""Offline unit tests for the warm Colab L4 daemon upload and fallback logic."""

from __future__ import annotations

import base64
import io
import tempfile
from pathlib import Path
import unittest
import urllib.error
from unittest.mock import patch

import trellis2_daemon as daemon


class TestTrellis2Daemon(unittest.TestCase):
    def test_verification_retries_the_same_bytes_and_keeps_negative_verdict(self) -> None:
        image = b"local candidate"
        error = urllib.error.HTTPError("https://example.test", 503, "unavailable", None, None)
        with patch.object(daemon, "post_api", side_effect=[error, {"verdict":{"pass":False,"totalScore":4}}]) as post, patch.object(daemon.time, "sleep"):
            result = daemon.verify_candidate("job", "lease", image, "refined prompt", 2)
        self.assertFalse(result["pass"])
        self.assertEqual(post.call_count, 2)
        first, second = post.call_args_list
        self.assertEqual(first, second)
        self.assertEqual(base64.b64decode(first.args[0]["processed"]), image)
        self.assertEqual(first.args[0]["generationAttempt"], 2)

    def test_permanent_bridge_error_includes_server_reason_and_does_not_retry(self) -> None:
        err = urllib.error.HTTPError("https://example.test", 400, "Bad Request", None, io.BytesIO(b'{"error":"Semi-mount upload checksum mismatch."}'))
        with patch.object(daemon.urllib.request, "urlopen", side_effect=err) as url:
            with self.assertRaisesRegex(urllib.error.HTTPError, "checksum mismatch"):
                daemon.verify_candidate("job", "lease", b"candidate")
        self.assertEqual(url.call_count, 1)

    def test_legacy_second_image_is_reusable_without_downloading_or_running_flux(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"semimount-attempt-2.png"
            sample = daemon.Image.new("RGB", (21, 12), "#8b552d")
            sample.save(path)
            with patch.object(daemon.urllib.request, "urlopen") as fetch:
                recovered = daemon.resume_candidate({"gates":{"semimount":{"status":"failed","attempt":1}}}, path)
            self.assertEqual(recovered.tobytes(), sample.tobytes())
            fetch.assert_not_called()

    def test_upload_glb_parallel_uses_fast_1_8mb_chunks(self) -> None:
        raw = bytes(range(256)) * 16_000  # ~4.1 MB
        received: dict[int, bytes] = {}

        def fake_post(payload: dict, timeout: int = 120) -> dict:
            self.assertEqual(payload["action"], "chunk")
            buf = base64.b64decode(payload["data"])
            received[payload["offset"]] = buf
            return {"ok": True}

        with patch.object(daemon, "post_api", side_effect=fake_post):
            count, size_used = daemon.upload_glb_parallel("job-1", "lease-1", raw)

        self.assertEqual(size_used, daemon.FAST_CHUNK_SIZE)
        self.assertEqual(count, 3)
        reassembled = b"".join(received[k] for k in sorted(received))
        self.assertEqual(reassembled, raw)

    def test_upload_glb_parallel_falls_back_to_240kb_on_http_400(self) -> None:
        raw = b"glTF" + (b"\x01\x02\x03\x04" * 150_000)  # ~600 KB
        received: dict[int, bytes] = {}

        def fake_post(payload: dict, timeout: int = 120) -> dict:
            buf = base64.b64decode(payload["data"])
            if len(buf) > 300_000:
                raise urllib.error.HTTPError(
                    url="https://example.com/api/colab",
                    code=400,
                    msg="Bad Request",
                    hdrs=None,
                    fp=io.BytesIO(b'{"error":"Invalid model chunk."}'),
                )
            received[payload["offset"]] = buf
            return {"ok": True}

        with patch.object(daemon, "post_api", side_effect=fake_post):
            count, size_used = daemon.upload_glb_parallel("job-2", "lease-2", raw)

        self.assertEqual(size_used, daemon.LEGACY_CHUNK_SIZE)
        self.assertEqual(count, 3)
        reassembled = b"".join(received[k] for k in sorted(received))
        self.assertEqual(reassembled, raw)

    def test_upload_glb_parallel_retries_transient_error(self) -> None:
        raw = b"glTF" + b"A" * 50_000
        calls = {"n": 0}

        def fake_post(payload: dict, timeout: int = 120) -> dict:
            calls["n"] += 1
            if calls["n"] == 1:
                raise TimeoutError("transient network blip")
            return {"ok": True}

        with patch.object(daemon, "post_api", side_effect=fake_post), patch.object(daemon.time, "sleep"):
            count, size_used = daemon.upload_glb_parallel("job-3", "lease-3", raw)

        self.assertEqual(calls["n"], 2)
        self.assertEqual(count, 1)
        self.assertEqual(size_used, daemon.FAST_CHUNK_SIZE)


if __name__ == "__main__":
    unittest.main()
