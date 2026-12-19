"""Local semantic masks, conservative color correction and GNM ocular UDIMs."""

import numpy as np
import cv2
from scipy.special import softmax
from scipy.ndimage import distance_transform_edt
from .fit import ROOT


def segment(rgb):
    from ai_edge_litert.interpreter import Interpreter

    # Google SelfieMulticlass v1, normalization from embedded TFLite metadata.
    m = Interpreter(model_path=str(ROOT / "models/selfie.tflite"), num_threads=2)
    m.allocate_tensors()
    h, w = rgb.shape[:2]
    ratio = 256 / max(w, h)
    sw, sh = max(1, round(w * ratio)), max(1, round(h * ratio))
    x, y = (256 - sw) // 2, (256 - sh) // 2
    image = np.zeros((1, 256, 256, 3), np.float32)
    image[0, y : y + sh, x : x + sw] = (
        cv2.resize(rgb, (sw, sh), interpolation=cv2.INTER_AREA).astype(np.float32)
        / 127.5
        - 1
    )
    m.set_tensor(m.get_input_details()[0]["index"], image)
    m.invoke()
    logits = m.get_tensor(m.get_output_details()[0]["index"])[0, y : y + sh, x : x + sw]
    return cv2.resize(softmax(logits, axis=-1), (w, h))


def balance(tone):
    # Only address a strong blue cast; never change a naturally warm portrait.
    r, g, b = np.asarray(tone, dtype=np.float32)
    strength = np.clip((b - r + 3) / 32, 0, 1)
    return 1 + strength * np.array([0.146, 0.035, -0.173], np.float32)


def lighting(samples, good, xy, tone):
    # Fit smooth, low-frequency RGB light variation in canonical face space.
    # Median cells keep extreme highlights, beard and skin detail out of the fit.
    x = np.clip(xy[:, 0] / 0.07, -1, 1)
    y = np.clip((xy[:, 1] - 0.28) / 0.09, -1, 1)
    design = np.column_stack([np.ones_like(x), x, y, x * y, x * x, y * y])
    cell = np.floor((1 + x) * 5) + 11 * np.floor((1 + y) * 5)
    m = []
    s = []
    for c in np.unique(cell[good]):
        select = good & (cell == c)
        if select.sum() > 30:
            m.append(design[select].mean(0))
            s.append(np.median(samples[select], axis=0))
    if len(m) < 8:
        return samples
    M = np.array(m)
    S = np.array(s)
    coef = np.linalg.solve(M.T @ M + np.diag([0, 1, 1, 2, 2, 2]), M.T @ (S - tone))
    field = (design @ coef).clip(-72, 72)
    return np.clip(samples - field * 0.67, 0, 255)


def reduce_cast(rgb, support, tone):
    """Remove broad chromatic shifts, but not pores or fine color differences."""
    weight = support.astype(np.float32)
    sigma = max(4, len(rgb) * 0.019)

    def blur(a):
        return cv2.GaussianBlur(a, (0, 0), sigma)

    low = blur(weight[:, :, None] * rgb) / np.maximum(blur(weight)[:, :, None], 0.0001)
    bias = low - tone
    bias -= bias.mean(axis=-1, keepdims=True)
    strength = np.clip((np.ptp(bias, axis=-1) - 12) / 40, 0, 0.82)
    return np.clip(rgb - strength[:, :, None] * bias, 0, 255)


def iris_color(img, screen, ids, tiles, scale, gains):
    """Only sample where the nearest surface is ocular, not an eyelid."""
    u, v = np.rint(screen[:, :2]).astype(int).T
    ix, iy = np.rint((screen[:, :2] + 0.5) / scale - 0.5).astype(int).T
    valid = (ix >= 0) & (iy >= 0) & (ix < img.shape[1]) & (iy < img.shape[0])
    if valid.sum() < 10:
        raise ValueError("Eyes out of frame")
    tri = ids[v.clip(0, ids.shape[0] - 1), u.clip(0, ids.shape[1] - 1)]
    valid &= (tri >= 0) & np.isin(tiles[tri], [1002, 1003, 1004, 1005])
    if valid.sum() < 10:
        return np.array([0.047, 0.031, 0.023]), False
    pigment = np.median(img[iy[valid], ix[valid]], axis=0) * gains
    if gains[0] > 1.09:
        pigment = 0.48 * pigment + 0.52 * pigment.mean() * np.array([1.12, 1.0, 0.88])
    return np.clip((pigment / 255) ** 2.2, 0.012, 0.25), True


def eye_tile(h, tile, base, size=256):
    """Shade original eye-interior UVs in anatomical coordinates. No new geometry."""
    from .texture import raster, local_uv

    faces = h.triangles[h.triangle_udim_tiles == tile]
    uv = local_uv(h, tile) * size - 0.5
    tri = np.concatenate((uv, np.ones((*uv.shape[:2], 1), np.float32)), axis=2)
    _, ids, bary = raster(tri, size, size, False)
    used = ids >= 0
    points = np.einsum(
        "ij,ijk->ik", bary[used], h.template_vertex_positions[faces[ids[used]]]
    )
    centre = h.template_vertex_positions[
        h.vertex_group_mask("pupils", "&left_eye" if tile == 1002 else "&right_eye")
    ].mean(0)
    x, y = ((points - centre)[:, :2] / 0.00575).T
    radius = np.hypot(x, y)
    angle = np.arctan2(y, x)
    fibers = 0.12 * np.sin(
        angle * 69 + np.sin(angle * 34) + radius * 4
    ) + 0.09 * np.cos(angle * 123 - radius * 3)
    iris = (
        base[None, :]
        * (1.15 + fibers - 0.52 * np.clip((radius - 0.77) * 5, 0, 1))[:, None]
    )
    iris = iris.clip(0.006, 0.36)
    pupil = np.clip((radius - 0.42) * 28, 0, 1)[:, None]
    iris = iris * pupil + 0.002 * (1 - pupil)
    sclera = (
        np.array([0.37, 0.338, 0.31]) * (1 - 0.38 * np.clip(abs(x) - 1, 0, 1))[:, None]
    )
    # Subtle peripheral warmth and radial iris crypts, not extra pupil geometry.
    veins = np.exp(-np.square(np.sin(angle * 26 + radius * 7) * 11)) * np.clip(
        radius - 1.28, 0, 0.7
    )
    sclera += veins[:, None] * [0.04, -0.028, -0.022]
    iris *= 1 + (0.09 * np.sin(angle * 97 + radius * 13) * np.cos(radius * 18))[:, None]
    rim = np.clip((radius - 0.98) * 16, 0, 1)[:, None]
    color = (iris * (1 - rim) + sclera * rim) * (
        1 - 0.52 * np.clip((y + 0.05) / 0.92, 0, 1)
    )[:, None]
    result = np.zeros((size, size, 3), np.uint8)
    result[used] = (255 * color.clip(0, 1) ** (1 / 2.2)).astype("uint8")
    pad = distance_transform_edt(~used, return_distances=False, return_indices=True)
    return result[tuple(pad)]
