"""Offline unit tests for the warm Colab L4 daemon upload and fallback logic."""

from __future__ import annotations

import base64
import io
import tempfile
from pathlib import Path
import unittest
import urllib.error
from unittest.mock import Mock, patch
from types import SimpleNamespace

import trellis2_daemon as daemon


class TestTrellis2Daemon(unittest.TestCase):
    def test_local_flux_redraw_is_clipped_to_stone_interiors(self) -> None:
        cutout = daemon.Image.new("RGBA", (100, 80))
        cutout.paste((180, 105, 61, 255), (16, 20, 85, 70))
        mask = daemon.Image.new("L", (200, 160))
        mask.paste(255, (74, 74, 94, 94))
        pool = Mock()
        pool.cutout.return_value = cutout
        from contextlib import nullcontext
        torch = SimpleNamespace(Generator=Mock(), inference_mode=nullcontext, cuda=SimpleNamespace(synchronize=Mock()))
        pool.get_flux.return_value = (Mock(return_value=SimpleNamespace(images=[daemon.Image.new("RGB", (1024, 1024), "blue")])), "test", 0)
        pool.is_flux_offloaded.return_value = True
        with patch.dict("sys.modules", {"torch":torch}):
            result, _, _ = daemon.run_flux_edit(pool, cutout, "Remove stones", "base", 1, lambda _:None, stone_mask=mask)
        clean, aligned = daemon.center_stone_edit(cutout, mask)
        source = daemon.Image.new("RGB", clean.size, "white")
        source.paste(clean, mask=clean.getchannel("A"))
        import numpy as np
        region = np.asarray(aligned)>0
        self.assertTrue(region.any())
        self.assertTrue(np.array_equal(np.asarray(result)[~region], np.asarray(source)[~region]))
        self.assertTrue((np.asarray(result)[region] == [0, 0, 255]).all())

    def test_resumed_quota_job_generates_only_image_three_and_blocks_3d_on_rejection(self) -> None:
        source = io.BytesIO()
        photo = daemon.Image.new("RGB", (40, 50), "white")
        photo.save(source, "PNG")
        job = {"id":"job", "leaseId":"lease", "original":base64.b64encode(source.getvalue()),
               "generateOpenSourceSemimount":True, "resumeSemimountAttempt":3,
               "gates":{"semimount":{"status":"failed","actionTaken":"Keep the metal and clear the stones"}}}
        gpu = SimpleNamespace(total_memory=22*1024**3, name="mock L4")
        torch = SimpleNamespace(cuda=SimpleNamespace(get_device_properties=lambda _:gpu))
        pool = Mock(host_ram_gib=52.0)
        with tempfile.TemporaryDirectory() as tmp, patch.object(daemon, "Path", return_value=Path(tmp)), \
             patch.dict("sys.modules", {"torch":torch}), patch.object(daemon, "post_api") as api, \
             patch.object(daemon, "run_flux_edit", return_value=(photo, "test", 0.0)) as flux, \
             patch.object(daemon, "verify_candidate", return_value={"pass":False, "totalScore":4, "defects":["Diamonds remain"]}) as verify:
            with self.assertRaisesRegex(RuntimeError, "Diamonds remain"):
                daemon.process_job(pool, job)
        flux.assert_called_once()
        self.assertEqual(verify.call_args.args[-1], 3)
        self.assertEqual({call.args[0]["action"] for call in api.call_args_list}, {"progress"})
        pool.get_trellis2.assert_not_called()

    def test_local_correction_uses_aligned_stone_mask_and_local_base_model(self) -> None:
        photo = daemon.Image.new("RGB", (200, 100), "white")
        job = {"primaryCropBox":[100, 500, 900, 1000], "stones":[
            {"box":[300, 600, 700, 800], "contour":[[10,10],[12,10],[10,12]]},
        ]}
        with patch.object(daemon, "post_api", side_effect=AssertionError("Unexpected image API call")), patch.object(daemon, "run_flux_edit") as flux:
            daemon.run_local_correction(None, photo, job, "Preserve the clasp", 188, print)
        args, kwargs = flux.call_args
        mask = kwargs["stone_mask"]
        self.assertEqual(mask.size, args[1].size)
        full_mask = daemon.Image.new("L", photo.size)
        full_mask.putpixel((140, 50), 255)
        center = daemon.crop_primary_item(full_mask, job["primaryCropBox"]).getbbox()
        self.assertEqual(mask.getpixel(center[:2]), 255)
        self.assertEqual(mask.getpixel((0, 0)), 0)
        self.assertIn("Preserve the clasp", args[2])
        self.assertEqual(args[3], daemon.BASE_FLUX_MODEL)
        self.assertEqual(photo.getpixel((140, 50)), (255, 255, 255))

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

    def test_complex_multi_stone_job_routes_attempt1_directly_to_base_flux(self) -> None:
        source = io.BytesIO()
        photo = daemon.Image.new("RGB", (64, 64), "white")
        photo.save(source, "PNG")
        stones = [{"id": f"G{i:03d}", "box": [200, 200, 400, 400], "contour": []} for i in range(12)]
        job = {
            "id": "job-complex",
            "leaseId": "lease-complex",
            "original": base64.b64encode(source.getvalue()),
            "generateOpenSourceSemimount": True,
            "stones": stones,
        }
        gpu = SimpleNamespace(total_memory=22 * 1024**3, name="mock L4")
        torch = SimpleNamespace(cuda=SimpleNamespace(get_device_properties=lambda _: gpu))
        pool = Mock(host_ram_gib=52.0)
        pool.get_sam2.return_value = None
        pool.cutout.return_value = daemon.Image.new("RGBA", (64, 64), (200, 200, 200, 255))
        models_called: list[str] = []

        def fake_flux(_pool, _photo, _prompt, model_id, _seed, _cb, stone_mask=None):
            models_called.append(model_id)
            return photo, "full_frame_base", 0.0

        def fake_post(payload, timeout=120):
            if payload.get("action") == "verify_pixel_mask":
                return {"ok": True, "verdict": {"pass": True, "totalScore": 10, "defects": []}}
            return {"ok": True}

        with tempfile.TemporaryDirectory() as tmp, patch.object(daemon, "Path", return_value=Path(tmp)), \
             patch.dict("sys.modules", {"torch": torch}), patch.object(daemon, "post_api", side_effect=fake_post), \
             patch.object(daemon, "run_flux_edit", side_effect=fake_flux) as flux_mock, \
             patch.object(daemon, "verify_candidate", return_value={"pass": False, "totalScore": 4, "diamondsRemoved": 0, "defects": ["test stop"]}):
            with self.assertRaisesRegex(RuntimeError, "test stop"):
                daemon.process_job(pool, job)
        self.assertEqual(len(models_called), 5)
        self.assertEqual(models_called[0], daemon.BASE_FLUX_MODEL)
        # Attempt 1 runs clean full-frame FLUX (no stone_mask composite pasting diamonds back)
        self.assertIsNone(flux_mock.call_args_list[0].kwargs.get("stone_mask"))

    def test_pixel_mask_gate_iterates_with_expert_added_boxes(self) -> None:
        photo = daemon.Image.new("RGB", (100, 100), "white")
        job = {
            "id": "job-mask",
            "leaseId": "lease-mask",
            "stones": [{"id": "G001", "box": [200, 200, 400, 400], "contour": []}],
        }
        pool = Mock()
        pool.get_sam2.return_value = None
        pool.cutout.return_value = daemon.Image.new("RGBA", (100, 100), (200, 180, 140, 255))
        calls = {"n": 0}

        def fake_post(payload, timeout=100):
            if payload.get("action") == "verify_pixel_mask":
                calls["n"] += 1
                if calls["n"] == 1:
                    return {
                        "ok": True,
                        "verdict": {
                            "pass": False,
                            "totalScore": 6,
                            "defects": ["Missed right shoulder stone"],
                            "additionalStoneBoxes": [[500, 600, 700, 800]],
                            "dilatePx": 1,
                        },
                    }
                return {"ok": True, "verdict": {"pass": True, "totalScore": 10, "defects": []}}
            return {"ok": True}

        with tempfile.TemporaryDirectory() as tmp, patch.object(daemon, "post_api", side_effect=fake_post):
            mask_img, report = daemon.run_pixel_mask_gate(pool, photo, job, Path(tmp), lambda _: None)
        self.assertIsNotNone(mask_img)
        self.assertEqual(calls["n"], 2)
        self.assertEqual(report["stoneCount"], 2)
        self.assertTrue(report["history"][-1]["pass"])

    def test_local_flux_composite_resizes_mismatched_output_dimensions(self) -> None:
        cutout = daemon.Image.new("RGBA", (100, 80))
        cutout.paste((180, 105, 61, 255), (16, 20, 85, 70))
        mask = daemon.Image.new("L", (200, 160))
        mask.paste(255, (74, 74, 94, 94))
        pool = Mock()
        pool.cutout.return_value = cutout
        from contextlib import nullcontext
        torch = SimpleNamespace(Generator=Mock(), inference_mode=nullcontext, cuda=SimpleNamespace(synchronize=Mock()))
        # Deliberately return a non-1024 size to prove the resize guard prevents ValueError in Image.composite
        pool.get_flux.return_value = (Mock(return_value=SimpleNamespace(images=[daemon.Image.new("RGB", (512, 512), "green")])), "test", 0)
        pool.is_flux_offloaded.return_value = True
        with patch.dict("sys.modules", {"torch": torch}):
            result, _, _ = daemon.run_flux_edit(pool, cutout, "Remove stones", "base", 1, lambda _: None, stone_mask=mask)
        self.assertEqual(result.size, (1024, 1024))


if __name__ == "__main__":
    unittest.main()
