"""Bound excessive OpenXR smiles on thin chins without modifying the rig."""

import numpy as np
from .texture import raster


def gap(h, posed):
    v = h.template_vertex_positions
    skin = (
        h.vertex_group_mask("skin_exterior", "-lower_lip", "-upper_lip", "-mouth_sock")
        & (v[:, 2] > 0.097)
        & (v[:, 1] < 0.227)
    )
    gum = h.vertex_group_mask("lower_teeth_and_gums")
    # Near-orthographic frontal depth, 0.25 mm pixels. Only compare below
    # the lip, not across the natural oral aperture. Positive = skin in front.
    q = np.array(posed * [4000, 4000, -1] + [200, -660, 0.23], np.float32)

    def depth(group):
        faces = h.triangles[group[h.triangles].all(1)]
        return raster(q[faces], 400, 360, True)[0]

    a, b = depth(skin), depth(gum)
    valid = np.isfinite(a) & np.isfinite(b)
    return float((b[valid] - a[valid]).min() * 1000) if valid.any() else float("inf")


def limits(h, x, v):
    def channel(key):
        return x.expression_basis[list(x.expression_names).index(key)]

    smile = channel("lip_corner_puller_l") + channel("lip_corner_puller_r")
    caps = []
    for jaw in np.linspace(0, 1, 5, dtype=np.float32):
        base = v + jaw * channel("jaw_drop")
        lo, hi = 0.0, 1.0
        for step in range(7):
            value = hi if step == 0 else 0.5 * (lo + hi)
            if gap(h, base + value * smile) > 0.23:
                lo = value
                if lo == 1:
                    break
            else:
                hi = value
        caps.append(lo)
    return caps
