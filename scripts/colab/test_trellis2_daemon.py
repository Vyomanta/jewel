"""Offline unit tests for the warm Colab L4 daemon upload and fallback logic."""

from __future__ import annotations

import base64
import io
import unittest
import urllib.error
from unittest.mock import patch

import trellis2_daemon as daemon


class TestTrellis2Daemon(unittest.TestCase):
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
