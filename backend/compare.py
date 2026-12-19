"""Matched OpenCV camera render from fitted topology, independent of orbit view."""

import base64
import numpy as np
import cv2
from PIL import Image
from .app import appearance
from .fit import shapes
from .appearance import segment
from .fidelity import project, indices, contour
from .texture import raster, local_uv


def png(rgb):
    return (
        "data:image/png;base64,"
        + base64.b64encode(cv2.imencode(".png", rgb)[1]).decode()
    )


def compare(src, a):
    h, _ = shapes()
    rgb = np.asarray(Image.open(src / "portrait.png"))
    seg = segment(rgb)
    height, width = rgb.shape[:2]
    s = min(1.0, 720 / max(height, width))
    wh = (round(width * s), round(height * s))
    ix = indices()
    xy = project(a)
    E = a["E"]
    z = (a["posed"] @ E[:3, :3].T + E[:3, 3])[:, 2]
    screen = np.column_stack([xy * s, z])
    depth, ids, b = raster(screen[h.triangles], *wh, True)
    inside = ids >= 0
    tri = ids[inside]
    corners = h.triangles[tri]
    weights = b[inside] / z[corners]
    weights /= weights.sum(1, keepdims=True)
    normals = h.compute_vertex_normals(a["posed"]) @ E[:3, :3].T
    light = (normals[corners] * weights[..., None]).sum(1) @ [-0.27, -0.32, -0.89]
    out = np.zeros((*inside.shape, 4), np.uint8)
    colors = np.full((len(tri), 3), 95.0)
    for tile, name in [
        (1001, "skin.png"),
        (1002, "eye.1002.png"),
        (1004, "eye.1004.png"),
    ]:
        sel = h.triangle_udim_tiles == tile
        valid = sel[tri]
        tex = cv2.imread(str(appearance(src) / name))
        uv = local_uv(h, tile)[np.cumsum(sel)[tri[valid]] - 1]
        uv = (uv * weights[valid, :, None]).sum(1)
        coords = np.rint(uv.clip(0, 1) * (np.array(tex.shape[1::-1]) - 1)).astype(int)
        colors[valid] = tex[coords[:, 1], coords[:, 0]]
    out[inside, :3] = (colors * (0.52 + 0.6 * np.maximum(0, light[:, None]))).clip(
        0, 255
    )
    out[inside, 3] = 255
    marks = np.zeros_like(out)
    sil = np.zeros_like(out)
    obs = a["landmarks"]
    pred = xy[ix]
    valid = a.get("weights", np.ones(len(ix))) > 0
    for pts, col in [(obs, (48, 162, 255, 255)), (pred, (200, 245, 30, 255))]:
        for pt in pts[valid]:
            cv2.circle(marks, tuple(np.rint(s * pt).astype(int)), 1, col, -1)
    for mask, color in [
        (seg[:, :, 3] > 0.56, (48, 162, 255, 255)),
        (inside, (200, 245, 30, 255)),
        (seg[:, :, 1] > 0.5, (255, 115, 197, 255)),
    ]:
        cs, _ = cv2.findContours(
            cv2.resize(mask.astype("uint8"), wh, interpolation=cv2.INTER_NEAREST),
            cv2.RETR_EXTERNAL,
            cv2.CHAIN_APPROX_SIMPLE,
        )
        cv2.drawContours(sil, cs, -1, color, 1)

    def measure(p):
        def region(*g):
            return p[h.vertex_group_mask(*g)[ix]]

        def size(axis, *g):
            return float(np.ptp(region(*g)[:, axis]))

        cheeks = size(0, "left_zygomatic_region", "right_zygomatic_region")
        jaw = size(0, "left_parotid_region", "right_parotid_region")
        eye = np.linalg.norm(
            region("left_orbital_region").mean(0)
            - region("right_orbital_region").mean(0)
        )
        return np.round(
            [
                cheeks / size(1, "hockey_mask"),
                jaw,
                cheeks,
                size(0, "chin_region"),
                size(1, "chin_region"),
                eye,
                size(0, "nose_region"),
                size(1, "nose_region"),
                size(0, "upper_lip_region", "lower_lip_region"),
            ],
            2,
        ).tolist()

    edge, target = contour(h, a, seg)
    err = np.linalg.norm(pred - obs, axis=1)[valid]
    return dict(
        render=png(out),
        marks=png(marks),
        sil=png(sil),
        photo=measure(obs),
        fit=measure(pred),
        median=float(np.median(err)),
        contour=float(np.median(np.linalg.norm(xy[edge] - target, axis=1)))
        if len(edge)
        else None,
        samples=len(edge),
    )
