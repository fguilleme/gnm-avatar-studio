"""Transfer a single, centred face to a local 25 Hz Player simulation.

The square crop is a fixed coordinate system, not a person tracker. No identity,
image, text or audio is included in the exported motion. Requires GNM V4.
"""

import argparse
from functools import lru_cache
import json
from pathlib import Path
import subprocess
import sys

import cv2
import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation

from backend.fit import shapes
from backend.fidelity import indices


@lru_cache(maxsize=1)
def template():
    h, x = shapes()
    ids = indices()
    if ids.shape != (729,) or ids[[1, 10, 170, 541, 226, 233]].tolist() != [
        12296,
        961,
        1278,
        7406,
        12282,
        12280,
    ]:
        raise ValueError("Expected the V4 EDGE_XXS landmark order")
    t = h.template_vertex_positions[ids].astype(float) * 1000
    # Choose rigid anchors by worst displacement over all OpenXR targets (mm).
    travel = np.linalg.norm(x.expression_basis[:, ids], axis=2).max(0) * 1000
    stable = (t[:, 1] > 255) & (t[:, 2] > 45) & (travel < 2.6)
    stable[[1, 175, 186, 546, 557]] = True
    return t, stable


def frontal(points):
    """Robust weak-perspective pose; undo it before measuring expressions."""
    t, stable = template()
    center = t[stable].mean(0)
    anchors = t[stable] - center
    observed = points * [1, -1]
    params = []
    z = np.r_[0.0, 0.0, 0.0, 3.0, observed[0, stable].mean(0)]
    for i, frame in enumerate(observed):

        def residual(p):
            rotated = Rotation.from_euler("YXZ", p[:3]).apply(anchors)
            return (rotated[:, :2] * p[3] + p[4:] - frame[stable]).ravel()

        fit = least_squares(residual, z, loss="soft_l1", f_scale=6, max_nfev=16)
        z = fit.x
        if (
            not 1 < z[3] < 7
            or np.max(np.abs(z[:3])) > 0.85
            or np.median(np.abs(fit.fun)) / z[3] > 6
        ):
            raise ValueError(f"Unreliable face at {i / 25:.2f} s; check crop")
        params.append(z)
    p = np.asarray(params)
    rotation = Rotation.from_euler("YXZ", p[:, :3]).as_matrix()
    projected = (observed - p[:, None, 4:]) / p[:, None, 3:4]
    flat = projected - (t[None, :, 2:3] - center[2]) * rotation[:, None, :2, 2]
    xy = np.linalg.solve(rotation[:, :2, :2], flat.transpose(0, 2, 1)).transpose(
        0, 2, 1
    )
    return xy + center[:2], np.rad2deg(p[:, :3]) * [1, -1, 1]


def iris(gray, outline):
    """Estimate the dark centre within the lid polygon, away from lashes."""
    poly = np.rint(outline).astype(np.int32)
    x, y, w, h = cv2.boundingRect(poly)
    if (
        w < 12
        or h < 6
        or x < 0
        or y < 0
        or x + w > gray.shape[1]
        or y + h > gray.shape[0]
    ):
        return np.full(2, np.nan)
    mask = np.zeros((h, w), np.uint8)
    cv2.fillPoly(mask, [poly - [x, y]], 1)
    valid = cv2.erode(mask, np.ones((5, 5), np.uint8), borderValue=0)
    yy, xx = np.nonzero(valid)
    if len(xx) < 40:
        return np.full(2, np.nan)
    patch = gray[y + yy, x + xx].astype(float)
    dark, light = np.percentile(patch, [10, 80])
    if light - dark < 24:
        return np.full(2, np.nan)
    weights = np.clip((light - patch) / (light - dark), 0, 1) ** 3
    return np.average(np.stack([x + xx, y + yy]), axis=1, weights=weights)


def sight(rgb, p):
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    gaze = []
    for k in (0, 371):
        eye = p[170 + k : 187 + k]
        horizontal = eye[5] - eye[16]
        if k:
            horizontal = -horizontal
        span = np.linalg.norm(horizontal)
        if span < 12:
            continue
        u = horizontal / span
        v = np.array([u[1], -u[0]])
        if (eye[0] - eye[9]) @ v < 0.18 * span:
            continue
        pos = iris(gray, eye)
        if np.isfinite(pos).all():
            shift = pos - (eye[5] + eye[16]) / 2
            gaze.append([shift @ u / span, shift @ v / span])
    return np.mean(gaze, axis=0) if gaze else np.full(2, np.nan)


def smooth(x, sigma=0.85):
    return gaussian_filter1d(x, sigma, axis=0, mode="nearest")


def unit(x):
    return np.clip(x, 0, 1)


def enamel(rgb, p):
    """Bright low-chroma area relative to nearby lip pigment, in mouth space."""
    axis = p[135] - p[510]
    width = np.linalg.norm(axis)
    if width < 12:
        return 0.0
    u = axis / width
    matrix = np.stack([u, [-u[1], u[0]]]) * 96 / width
    offset = [48, 30] - matrix @ ((p[226] + p[233]) / 2)
    patch = cv2.warpAffine(rgb, np.column_stack([matrix, offset]), (96, 60)).astype(
        float
    )
    r, g, b = patch.transpose(2, 0, 1)
    threshold = np.percentile(g[[9, 10, 49, 50], 20:76], 50) + 24
    pale = (g > threshold) & (r - g < 0.32 * g) & (b > 0.67 * g)
    return unit(pale[13:42, 12:84].mean() * 2.9)


def transfer(points, gaze, teeth=None):
    xy, angles = frontal(points)
    yaw, pitch, roll = smooth(angles).T
    # Cancel modest camera tilt bias, not deliberate turns.
    pitch -= np.clip(np.median(pitch), -4, 4)
    yaw -= np.clip(np.median(yaw), -4, 4)
    result = dict(
        yaw=yaw.clip(-30, 30), pitch=pitch.clip(-20, 20), roll=roll.clip(-22, 22)
    )
    for col, name, angle, gain in [(0, "gazeX", yaw, 6.5), (1, "gazeY", pitch, 3.8)]:
        # Bridge closures, never use a shadow on closed lids as an iris.
        valid = np.flatnonzero(np.isfinite(gaze[:, col]))
        counter = -angle * (0.038 if col == 0 else 0.05)
        if len(valid) > 2:
            motion = np.interp(np.arange(len(xy)), valid, gaze[valid, col])
            measured = smooth(motion - np.median(motion), 0.72) * gain
            # Small residuals are usually pupil-localization noise; keep the
            # camera lock there, but let a clear sidelong glance override it.
            offset = measured + np.median(counter) - counter
            weight = 0.2
            if col == 0:
                weight = 0.18 + 0.46 * unit((abs(offset) - 0.20) / 0.55)
                # Trust a clear iris excursion, not head rotation alone.
                weight += 0.15 * unit((abs(measured) - 0.24) / 0.36)
                # Ease out of camera lock for a sustained side fixation.
                # Keep the peak blend below one, even at extreme yaw.
                weight += 0.17 * unit((abs(measured) - 0.45) / 0.27)
            counter += offset * weight
        result[name] = np.clip(counter, -0.75, 0.75)

    def y(*idx):
        return xy[:, idx, 1].mean(1)

    def x(i):
        return xy[:, i, 0]

    # Separate lip aperture from the rise of both corners. V4 landmarks
    # 226/233 border the actual opening, not the inner teeth or the chin.
    gap = smooth(y(226, 227, 597) - y(233, 234, 603), 0.44)
    width = smooth(x(135) - x(510), 0.6)
    rest = np.clip(np.percentile(width, 22), 44, 54)
    opened = unit((gap - 1) / 30)
    wide = unit((width - rest) / 11)
    narrow = unit((rest - width - 0.8) / 6.5)
    mid = (y(226) + y(233)) / 2
    lift = smooth(y(135, 510) - mid) - gap * 0.19
    lift -= np.percentile(lift, 30)
    smile = smooth(0.67 * wide + 0.38 * unit(lift / 4) + 0.07 - 0.19 * narrow, 0.76)
    imbalance = smooth(y(135) - y(510))
    imbalance -= np.median(imbalance)
    top = smooth(y(226) - y(1), 0.7)
    upper = unit((top - np.percentile(top, 20) - 0.5) / 7) * unit(gap / 6)
    # A bright smile opens at the upper lip; don't solve it by dropping
    # the whole jaw. Suppress false detections on closed or pursed lips.
    visible = 0 if teeth is None else smooth(teeth, 0.55) * unit((gap - 1) / 5)
    result.update(
        jaw=unit(opened * 0.75 - 0.065 * upper - 0.065 * visible),
        upperLip=unit(0.11 * upper + 0.32 * visible),
        lowerLip=opened * 0.12,
        press=unit(1 - gap / 3.5) * 0.46,
        pucker=narrow * 0.8,
        stretch=wide * 0.32,
        shift=np.clip(
            smooth(x(226) - x(1) - np.median(x(226) - x(1))) / 13, -0.22, 0.22
        ),
    )
    crinkle = smooth(y(53, 54, 438, 439) - y(1))
    result["nose"] = unit((crinkle - np.median(crinkle) - 0.6) / 4) * 0.26
    for s, k, j, sign in [("L", 0, 0, 1), ("R", 371, 386, -1)]:
        gap_eye = smooth(
            y(170 + k, 171 + k, 183 + k) - y(178 + k, 179 + k, 180 + k), 0.42
        )
        baseline = np.clip(np.percentile(gap_eye, 52), 7, 9)
        closure = unit((baseline - gap_eye - 0.45) / (baseline - 2.25))
        result["lid" + s] = unit((gap_eye - baseline + 0.2) / 4.2) - closure
        # Eye corners move down in a blink. Use the fixed face frame for brows.
        for name, value in [("inner", y(9 + j, 10 + j)), ("outer", y(11 + j, 12 + j))]:
            raise_by = smooth(value) - np.percentile(value, 42)
            result[name + s] = np.clip(raise_by / 5.5, -0.74, 1)
        corner = smile + sign * imbalance * 0.045
        result["smile" + s] = np.clip(corner, -0.13, 0.86)
        result["tight" + s] = unit((baseline - gap_eye) * 0.17 + corner * 0.26) * (
            1 - closure
        )
        # V4 mid-cheek landmarks, outside the moving lips and eyelids.
        # Estimate each side's rise relative to its own resting height.
        ids = [17, 18, 145] if s == "L" else [403, 404, 519]
        heights = xy[:, ids, 1]
        rest_y = np.percentile(heights, 30, axis=0)
        rise = smooth(np.median(heights - rest_y, axis=1), 1.35)
        cheek = unit(
            0.55 * unit(smooth(corner, 1.35))
            + 0.45 * unit((rise - 0.25) / 2.8)
            + 0.16 * result["tight" + s]
        )
        # A rounded vowel can pull the tracked cheek down briefly. Let the
        # cheek relax over several 40 ms frames, never delay the lip shape.
        for i in range(1, len(cheek)):
            cheek[i] = max(cheek[i], 0.78 * cheek[i - 1])
        result["cheek" + s] = cheek
    frames = np.column_stack(list(result.values()))
    if not np.isfinite(frames).all():
        raise ValueError("Invalid motion")
    return dict(
        format="gnm-motion-1", channels=list(result), frames=frames.round(4).tolist()
    )


@lru_cache(maxsize=1)
def landmark_model():
    from gnm.shape import gnm_numpy as n
    from gnm.prediction.predictors import landmarks
    from gnm.prediction.models import catalog

    model = landmarks.LandmarkModel.from_remote(
        version=n.GNMMajorVersion.V4,
        variant=n.GNMVariant.HEAD,
        preset=catalog.LandmarkModelPreset.EDGE_XXS,
    )
    if not np.array_equal(model.decoder.metadata.landmark_indices, indices()):
        raise ValueError("Unexpected landmark topology")
    return model


def capture(video, crop):
    from gnm.prediction.predictors.core.rectangle import Rectangle

    model = landmark_model()
    roi = model.roi_from_box(Rectangle(top_left=[180.0, 178.0], size=[430.0, 534.0]))
    x, y, size = crop
    if not video.is_file() or min(x, y) < 0 or size < 128:
        raise ValueError("Expected a local video and a square crop of at least 128 px")
    vf = f"crop={size}:{size}:{x}:{y},fps=25,scale=840:840"
    command = [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-xerror",
        "-i",
        str(video.resolve()),
        "-an",
        "-vf",
        vf,
        "-frames:v",
        "751",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "-",
    ]
    points = []
    gaze = []
    teeth = []
    with subprocess.Popen(command, stdout=subprocess.PIPE) as proc:
        assert proc.stdout is not None
        try:
            while data := proc.stdout.read(840 * 840 * 3):
                rgb = np.frombuffer(data, dtype=np.uint8).reshape((840, 840, 3))
                p = model.predict_from_rois(
                    [rgb], [roi], batch_size=1, refinement_steps=1
                ).image_coordinates[0]
                points.append(p)
                gaze.append(sight(rgb, p))
                teeth.append(enamel(rgb, p))
            if proc.wait() != 0:
                raise ValueError("Video decode failed")
        finally:
            if proc.poll() is None:
                proc.kill()
    if not 2 <= len(points) <= 750:
        raise ValueError("Expected 2–750 frames (up to 30 s at 25 Hz)")
    return transfer(np.asarray(points), np.asarray(gaze), np.asarray(teeth))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument(
        "--crop", type=int, nargs=3, metavar=("X", "Y", "SIZE"), required=True
    )
    args = parser.parse_args()
    json.dump(
        capture(args.video, args.crop),
        sys.stdout,
        allow_nan=False,
        separators=(",", ":"),
    )
