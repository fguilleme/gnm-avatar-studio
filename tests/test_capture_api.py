"""Private motion imports: only disposable video and local model inference."""

import base64
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app import app


@pytest.fixture
def movie(tmp_path):
    portrait = Path(
        "vendor/GNM/gnm/prediction/fitter/sample_data/single_image/image_01.jpg"
    )
    if not portrait.is_file() or not Path("models/prediction/v4_0/landmarks/head/edge_xxs/metadata.json").is_file():
        pytest.skip("requires installed GNM sample and landmark model")
    dst = tmp_path / "take.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-loop",
            "1",
            "-i",
            str(portrait),
            "-vf",
            "scale=640:640:force_original_aspect_ratio=decrease,pad=640:640:(ow-iw)/2:(oh-ih)/2",
            "-t",
            "0.60",
            "-an",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            str(dst),
        ],
        check=True,
    )
    return {"video": ("sample.mp4", dst.read_bytes(), "video/mp4")}


def test_select_face_and_capture(movie):
    with TestClient(app, base_url="http://localhost") as client:
        result = client.post("/api/v1/capture/inspect", files=movie)
        assert result.status_code == 200, result.text[:200]
        preview = result.json()
        assert preview["width"] == preview["height"] == 640
        assert preview["faces"] and base64.b64decode(preview["poster"]).startswith(
            b"\xff\xd8"
        )
        data = dict(**preview["faces"][0], start=0, duration=0.4)
        take = client.post("/api/v1/capture/extract", data=data, files=movie)
        assert take.status_code == 200, take.text[:200]
        payload = take.json()
        assert len(payload["score"]["frames"]) == 10
        assert len(payload["score"]["channels"]) == 25
        assert len(base64.b64decode(payload["points"])) == 10 * 729 * 4
        assert base64.b64decode(payload["clip"])[4:8] == b"ftyp"
        assert "no-store" in take.headers["cache-control"]


def test_capture_guardrails(movie):
    with TestClient(app, base_url="http://localhost") as client:
        url = "/api/v1/capture/extract"
        data = dict(x=0, y=0, size=640, start=0, duration=0.4)
        for change in [dict(duration=31), dict(x=1), dict(y=-1), dict(start=2)]:
            assert (
                client.post(url, data={**data, **change}, files=movie).status_code
                == 422
            )
        assert (
            client.post(
                url, data=data, files=movie, headers={"Origin": "https://foreign.test"}
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/v1/capture/inspect", files={"video": ("a.mp4", b"not video")}
            ).status_code
            == 422
        )
        # A transcription must not turn a silent take into synthesised speech.
        result = client.post(url, data={**data, "text": "Bonjour"}, files=movie)
        assert result.status_code == 200
        assert result.json()["alignment_error"] and not result.json()["phones"]


def test_capture_ipa(movie, tmp_path):
    wav = Path("evidence/p4/papa.wav")
    if not wav.exists():
        pytest.skip("local French alignment fixture unavailable")
    source = tmp_path / "speech.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-stream_loop",
            "-1",
            "-i",
            str(tmp_path / "take.mp4"),
            "-i",
            str(wav),
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-shortest",
            str(source),
        ],
        check=True,
    )
    with TestClient(app, base_url="http://localhost") as client:
        data = dict(
            x=0,
            y=0,
            size=640,
            start=0,
            duration=2.4,
            text="Papa prépare une bonne soupe.",
            language="fr",
        )
        result = client.post(
            "/api/v1/capture/extract",
            data=data,
            files={"video": ("speech.mp4", source.read_bytes())},
        )
        assert result.status_code == 200, result.text[:200]
        body = result.json()
        assert not body["alignment_error"] and any(
            p["family"] == "MBP" for p in body["phones"]
        )
        assert all(0 <= p["peak"] <= 2.4 and 0 <= p["jaw"] <= 1 for p in body["phones"])
        score = body["score"]
        for phone in body["phones"]:
            row = score["frames"][phone["frame"]]
            assert abs(phone["frame"] / 25 - phone["peak"]) <= 0.04
            assert phone["press"] == row[score["channels"].index("press")]
            assert phone["pucker"] == row[score["channels"].index("pucker")]
            if phone["family"] == "MBP":
                assert phone["expected_press"] > 0 and phone["expected"] == 0
