"""Bounded post-fit ICP in GNM coefficient space. Coordinates in source pixels."""

import json
import time
from functools import lru_cache
import numpy as np
import cv2
from PIL import Image
from scipy.spatial import cKDTree, ConvexHull
from .fit import ROOT
from .appearance import segment


@lru_cache
def indices():
    meta = json.loads(
        (
            ROOT / "models/prediction/v4_0/landmarks/head/edge_xxs/metadata.json"
        ).read_text()
    )
    return np.array(meta["signatures"][0]["tasks"][0]["landmarks"]["landmark_indices"])


def project(a, v=None):
    E, K = a["E"], a["K"]
    v = a["posed"] if v is None else v
    p = (v @ E[:3, :3].T + E[:3, 3]) @ K.T
    return p[:, :2] / p[:, 2:]


def report(a):
    err = np.linalg.norm(project(a)[indices()] - a["landmarks"], axis=1)[
        a["weights"] > 0
    ]
    return dict(
        median_px=float(np.median(err)),
        p90_px=float(np.percentile(err, 90)),
        fx=float(a["K"][0, 0]),
        fy=float(a["K"][1, 1]),
        seconds=float(a["seconds"]),
    )


def contour(h, a, seg):
    mask = (seg[:, :, 3] > 0.56).astype("uint8")
    edge = mask - cv2.erode(mask, np.ones((3, 3), "uint8"))
    y, x = np.where(
        (edge > 0)
        & (cv2.dilate(seg[:, :, [1, 4, 5]].sum(2), np.ones((7, 7), "uint8")) < 0.2)
    )
    if len(x) < 20:
        return np.array([], int), np.empty((0, 2))
    face = np.flatnonzero(h.vertex_group_mask("hockey_mask"))
    xy = project(a)
    hull = face[ConvexHull(xy[face]).vertices]
    t = h.template_vertex_positions[hull]
    hull = hull[(t[:, 1] < 0.3) & (t[:, 1] > 0.18)]
    pts = np.column_stack([x, y])
    dist, match = cKDTree(pts).query(xy[hull])
    ok = dist < 0.046 * np.ptp(xy[face, 0])
    return hull[ok], pts[match[ok]]


def evaluate(h, a, identity):
    return h(
        identity=identity,
        **{k: a[k] for k in ("expression", "rotations", "translation")},
    )


def improve(h, records, folders):
    start = time.monotonic()
    n = 48
    blocks = []
    ix = indices()
    for i, (a, d) in enumerate(zip(records, folders)):
        seg = segment(np.asarray(Image.open(d / "portrait.png")))
        edge, target = contour(h, a, seg)
        ids = np.r_[ix, edge]
        obs = np.vstack([a["landmarks"], target])
        base = project(a)[ids]
        s = max(0.35, np.ptp(base[:, 0]) / 300)
        weights = a["weights"].astype(float)
        weights = np.clip(weights / np.median(weights[weights > 0]), 0, 3)
        weights[
            h.vertex_group_mask(
                "upper_lip_region",
                "lower_lip_region",
                "left_cheek_region",
                "right_cheek_region",
            )[ix]
        ] *= 0.35
        weights[
            h.vertex_group_mask(
                "chin_region",
                "left_parotid_region",
                "right_parotid_region",
                "nose_region",
                "left_brow_region",
                "right_brow_region",
            )[ix]
        ] *= 1.6
        weights = np.r_[weights, np.full(len(edge), 1.6)]
        # At fixed pose the shape and centers of rotation are affine in identity.
        J = np.zeros((len(ids), 2, n + 4 * len(records)))
        for k in range(n):
            ident = a["identity"].copy()
            ident[k] += 0.1
            J[:, :, k] = (project(a, evaluate(h, a, ident)[ids]) - base) * 10
        j = n + 4 * i
        for k in range(3):
            J[:, :, j + k] = project(a, a["posed"][ids] + np.eye(3)[k] * 0.001) - base
        J[:, :, j + 3] = (base - a["K"][:2, 2]) * 0.01
        blocks.append((J / s, (obs - base) / s, weights))
    A, y, w = map(np.concatenate, zip(*blocks))
    delta = np.zeros(A.shape[-1])
    prior = np.r_[np.full(n, 4.0), np.tile([1.0, 1.0, 0.25, 0.8], len(records))]
    for _ in range(5):
        r = A @ delta - y
        W = w / np.sqrt(1 + (r * r).sum(1) / 2.25)
        B = A.reshape(-1, len(delta))
        lhs = B.T * np.repeat(W, 2)
        delta = np.linalg.solve(lhs @ B + np.diag(prior**2), lhs @ y.ravel())
        delta[:n] = np.clip(delta[:n], -0.48, 0.48)
    for scale in [1, 0.5, 0.25, 0.125, 0]:
        new = []
        for i, a in enumerate(records):
            z = delta * scale
            ident = a["identity"].copy()
            ident[:n] += z[:n]
            k = a["K"].copy()
            j = n + 4 * i
            k[0, 0] *= 1 + z[j + 3] * 0.01
            k[1, 1] *= 1 + z[j + 3] * 0.01
            b = dict(
                a,
                identity=ident,
                K=k,
                translation=(a["translation"] + z[j : j + 3] * 0.001).astype("f"),
                neutral=h(identity=ident),
            )
            b["posed"] = evaluate(h, b, ident)
            b["seconds"] = a["seconds"] + time.monotonic() - start
            new.append(b)
        if all(
            report(b)["median_px"] <= report(a)["median_px"] * 1.08 + 0.02
            and report(b)["p90_px"] <= report(a)["p90_px"] * 1.05 + 0.01
            for a, b in zip(records, new)
        ):
            return new
    raise ValueError("Unstable camera refinement")
