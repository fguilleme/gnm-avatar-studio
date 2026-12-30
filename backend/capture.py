"""Private, request-scoped video previews. No media URLs or shared avatar writes."""

import base64
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from threading import Lock
from typing import Annotated, Literal

import cv2
import numpy as np
from fastapi import APIRouter, Form, HTTPException, UploadFile

from scripts.expression_capture import enamel, landmark_model, sight, transfer
from .alignment import align, normalize
from .articulation import target
from .live_audio import as_wav
from .speech_api import worker

router = APIRouter(prefix="/api/v1/capture")
busy = Lock()
# The only resource FFmpeg may read is the seekable upload on stdin. Disallow
# playlists, external references, file paths and network protocols.
INPUT = ["-protocol_whitelist", "fd", "-format_whitelist", "mov,matroska,webm"]


def encoded(data):
    return base64.b64encode(data).decode("ascii")


def run(video, command):
    video.file.seek(0)
    return subprocess.run(
        command,
        stdin=video.file,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=90,
    ).stdout


def process(video, start, action):
    if not video.size or video.size > 256_000_000:
        raise HTTPException(413, "Choose a video up to 256 MB")
    if not busy.acquire(False):
        raise HTTPException(429, "Another motion capture is running")
    try:
        info = json.loads(
            run(
                video,
                [
                    "ffprobe",
                    "-v",
                    "error",
                    *INPUT,
                    "-select_streams",
                    "v:0",
                    "-show_entries",
                    "stream=width,height:stream_side_data=rotation:format=duration",
                    "-of",
                    "json",
                    "-i",
                    "fd:",
                ],
            )
        )
        streams = info.get("streams", [])
        if not streams:
            raise ValueError("Video track required")
        s = streams[0]
        w, h = s.get("width", 0), s.get("height", 0)
        if min(w, h) < 128 or max(w, h) > 8192 or w * h > 10_000_000:
            raise ValueError("Expected video between 128 px and 10 MP")
        if any(side.get("rotation", 0) % 180 for side in s.get("side_data_list", [])):
            w, h = h, w
        seconds = float(info.get("format", {}).get("duration", 0))
        if not 0.08 <= seconds <= 7200 or not start < seconds:
            raise ValueError("Check video duration and start time (up to 2 hours)")
        args = [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-threads",
            "2",
            *INPUT,
            "-ss",
            str(start),
            "-i",
            "fd:",
            "-map",
            "0:v:0",
        ]
        return action(args, w, h, seconds)
    except subprocess.TimeoutExpired as e:
        raise HTTPException(408, "Video processing timed out") from e
    except (subprocess.CalledProcessError, json.JSONDecodeError) as e:
        raise HTTPException(422, "Cannot decode video. Try MP4, MOV or WebM.") from e
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    except OSError as e:
        raise HTTPException(503, "Check FFmpeg, ffprobe and local model files") from e
    finally:
        busy.release()


def faces(rgb, w, h):
    # The GNM detector returns a single face. Scan overlapping square windows
    # along the long axis so that split-screen interviews offer both speakers.
    from gnm.prediction.predictors.detectors.iterative_detector import IterativeDetector

    model = landmark_model()
    detector = IterativeDetector(model=model)
    height, width = rgb.shape[:2]
    side = min(height, width)
    span = abs(height - width)
    found = []
    for pos in np.linspace(
        0, span, min(9, 1 + int(np.ceil(2 * span / side))), dtype=int
    ):
        x, y = (pos, 0) if width > height else (0, pos)
        im = cv2.resize(rgb[y : y + side, x : x + side], (640, 640))
        if im.std() < 6:
            continue
        for box in detector.predict_from_image(im):
            if box.confidence < 0.92:
                continue
            pts = model.predict_from_rois(
                [im], [model.roi_from_box(box)], batch_size=1, refinement_steps=0
            ).image_coordinates[0]
            eyes = pts[[175, 186, 546, 557]].reshape(2, 2, 2).mean(1)
            distance = np.linalg.norm(eyes[0] - eyes[1])
            if not 35 < distance < 290 or not np.all(
                (pts[[175, 186, 546, 557, 226, 233]] > 0)
                & (pts[[175, 186, 546, 557, 226, 233]] < 640)
            ):
                continue
            cx, cy = (eyes.mean(0) * side / 640 + [x, y]) * [w / width, h / height]
            size = min(
                min(w, h), max(128, round(float(distance * min(w, h) / 640 * 4.45)))
            )
            found.append((box.confidence, float(cx), float(cy), size))
    result = []
    for _, cx, cy, size in sorted(found, reverse=True):
        if any(np.hypot(cx - a, cy - b) < 0.28 * size for a, b, _ in result):
            continue
        result.append((cx, cy, size))
    return [
        dict(
            x=max(0, min(w - s, round(a - 0.5 * s))),
            y=max(0, min(h - s, round(b - 0.41 * s))),
            size=s,
        )
        for a, b, s in sorted(result, key=lambda v: (v[1], v[0]))
    ]


@router.post("/inspect")
def inspect_video(video: UploadFile, start: Annotated[float, Form(ge=0, le=7200)] = 0):
    def inspect(args, w, h, seconds):
        poster = run(
            video,
            [
                *args,
                "-frames:v",
                "1",
                "-vf",
                "scale=960:960:force_original_aspect_ratio=decrease",
                "-f",
                "image2pipe",
                "-c:v",
                "mjpeg",
                "-q:v",
                "2",
                "-",
            ],
        )
        if not poster:
            raise ValueError("No frame at this time")
        image = cv2.imdecode(np.frombuffer(poster, np.uint8), cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError("Invalid preview frame")
        return dict(
            width=w,
            height=h,
            duration=seconds,
            poster=encoded(poster),
            faces=faces(cv2.cvtColor(image, cv2.COLOR_BGR2RGB), w, h),
        )

    return process(video, start, inspect)


def caption_mask(reader):
    # Optional: retain only small bright marks fixed in screen space.
    count = int(reader.get(cv2.CAP_PROP_FRAME_COUNT))
    if count < 25:
        raise ValueError("Caption filtering needs at least one second")
    samples = []
    for i in np.linspace(0, count - 1, 15, dtype=int):
        reader.set(cv2.CAP_PROP_POS_FRAMES, int(i))
        ok, frame = reader.read()
        if ok:
            samples.append(cv2.resize(frame, (840, 840)).min(2) > 208)
    reader.set(cv2.CAP_PROP_POS_FRAMES, 0)
    if not samples:
        raise ValueError("Could not sample captions")
    fixed = (np.mean(samples, axis=0) > 0.9).astype("uint8")
    _, labels, stats, _ = cv2.connectedComponentsWithStats(fixed)
    keep = (
        (stats[:, 4] >= 9)
        & (stats[:, 4] < 1400)
        & (stats[:, 3] < 70)
        & (stats[:, 2] < 110)
    )
    keep[0] = False
    selected = keep[labels.astype(np.int32, copy=False)]
    return cv2.dilate(selected.astype("uint8"), np.ones((3, 3), np.uint8))


def track(path, captions):
    from gnm.prediction.predictors.core.rectangle import Rectangle

    reader = cv2.VideoCapture(str(path))
    model = landmark_model()
    roi = model.roi_from_box(Rectangle(top_left=[200.0, 140.0], size=[440.0, 540.0]))
    points, gaze, teeth, covered = [], [], [], []
    try:
        mask = caption_mask(reader) if captions else None
        while len(points) < 750:
            ok, bgr = reader.read()
            if not ok:
                break
            rgb = cv2.cvtColor(cv2.resize(bgr, (840, 840)), cv2.COLOR_BGR2RGB)
            if mask is not None:
                rgb = cv2.inpaint(rgb, mask, 3, cv2.INPAINT_NS)
            p = model.predict_from_rois(
                [rgb], [roi], batch_size=1, refinement_steps=1
            ).image_coordinates[0]
            if not np.isfinite(p).all() or np.max(np.abs(p)) > 4000 or rgb.std() < 6:
                raise ValueError(f"Lost face at {len(points) / 25:.2f} s. Adjust crop.")
            points.append(p)
            if mask is not None:
                cx, cy = np.mean(p[[226, 233]], axis=0).astype(int)
                radius = int(np.linalg.norm(p[135] - p[510]) * 0.55)
                area = mask[
                    max(0, cy - radius // 2) : cy + radius // 2,
                    max(0, cx - radius) : cx + radius,
                ]
                covered.append(round(float(area.mean()), 3) if area.size else 1)
            gaze.append(sight(rgb, p))
            teeth.append(enamel(rgb, p))
    finally:
        reader.release()
    if len(points) < 2:
        raise ValueError("Select a longer section with one visible face")
    pts = np.asarray(points)
    score = transfer(pts, np.asarray(gaze), np.asarray(teeth))
    # Signed quarter pixels: even points beyond the edge keep their direction.
    return dict(
        score=score,
        covered=covered,
        points=encoded(np.rint(pts * 4).astype("<i2").tobytes()),
    )


def phonemes(path, text, language, score):
    # Align the preview itself (same time origin, including trims). No TTS,
    # conversation storage, public clip registry or persistent transcript cache.
    pcm = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-i",
            str(path),
            "-vn",
            "-ar",
            "16000",
            "-ac",
            "1",
            "-f",
            "s16le",
            "-",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=15,
    ).stdout
    data = worker.submit(
        align, as_wav(pcm, 16000), normalize(text, language), language, path.parent
    ).result()
    channels = score["channels"]
    for phone in data["phonemes"]:
        family, weights = target(phone["symbol"], language)
        frame = min(len(score["frames"]) - 1, int(phone["peak"] * 25 + 0.5))
        row = score["frames"][frame]
        phone.update(
            family=family,
            frame=frame,
            jaw=row[channels.index("jaw")],
            expected=weights["jaw_drop"],
            press=row[channels.index("press")],
            expected_press=weights.get("lip_pressor_l", 0),
            pucker=row[channels.index("pucker")],
            expected_pucker=weights.get("lip_pucker_l", 0),
        )
    return data["phonemes"]


@router.post("/extract")
def extract(
    video: UploadFile,
    x: Annotated[int, Form(ge=0)],
    y: Annotated[int, Form(ge=0)],
    size: Annotated[int, Form(ge=128)],
    start: Annotated[float, Form(ge=0, le=7200)],
    duration: Annotated[float, Form(ge=0.08, le=30)],
    captions: Annotated[bool, Form()] = False,
    language: Annotated[Literal["fr", "en", "ru"], Form()] = "fr",
    text: Annotated[str, Form(max_length=950)] = "",
):
    def take(args, w, h, seconds):
        if x + size > w or y + size > h or start + duration > seconds + 0.04:
            raise ValueError("Crop or time selection outside the video")
        with TemporaryDirectory() as work:
            path = Path(work) / "clip.mp4"
            run(
                video,
                [
                    *args,
                    "-map",
                    "0:a:0?",
                    "-t",
                    str(duration),
                    "-vf",
                    f"fps=25,crop={size}:{size}:{x}:{y}:exact=1,scale=640:640,setsar=1",
                    "-c:v",
                    "libx264",
                    "-threads",
                    "2",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "17",
                    "-maxrate",
                    "4M",
                    "-bufsize",
                    "4M",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-ac",
                    "1",
                    "-b:a",
                    "96k",
                    "-map_metadata",
                    "-1",
                    "-movflags",
                    "+faststart",
                    str(path),
                ],
            )
            data = track(path, captions)
            phones, error = [], ""
            if text.strip():
                try:
                    phones = phonemes(path, text, language, data["score"])
                except (ValueError, subprocess.SubprocessError, OSError, RuntimeError):
                    error = "Alignment unavailable. Check audio, language, transcript and speech model."
            return dict(
                **data,
                clip=encoded(path.read_bytes()),
                phones=phones,
                alignment_error=error,
            )

    return process(video, start, take)
