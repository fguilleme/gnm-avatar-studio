"""Compact polar surface, from the fitted head rather than a generic sphere."""

import numpy as np
from scipy.spatial import cKDTree


def surface(h, v):
    m = h.vertex_group_mask("skin_exterior", "-ears") & (v[:, 1] > 0.19)
    t = h.triangles[m[h.triangles].all(1)]
    points = np.concatenate(
        [v[m], v[t].mean(1), *(0.5 * (v[t[:, k]] + v[t[:, k - 1]]) for k in range(3))]
    )
    p = points * 1000 - [0, 302, 14]
    r = np.linalg.norm(p, axis=1)
    theta, a = np.meshgrid(
        np.linspace(0, 2.4, 33), np.arange(64) * np.pi / 32, indexing="ij"
    )
    # Rays toward the eyes, nose and jaw are not scalp samples. Extend temple
    # radii into this unused region instead of fitting the protruding nose.
    theta = np.minimum(theta, 1.58 + 0.82 * np.clip(-np.cos(a), 0, 1))
    dirs = np.stack(
        [np.sin(a) * np.sin(theta), np.cos(theta), np.cos(a) * np.sin(theta)], -1
    )
    dist, ix = cKDTree(p / r[:, None]).query(dirs, k=6)
    weights = 1 / (0.0001 + dist**2)
    return ((weights * r[ix]).sum(2) / weights.sum(2)).round(2).tolist()


def estimate(semantic, source, observed, cutoff, xy, h):
    if cutoff is None:
        return dict(style="bald", color="#382920", line=0)
    y, x = np.where(semantic[:, :, 1] > 0.68)
    if x.size < 10 or not np.any(observed):
        return dict(style="bald", color="#382920", line=0)
    eyes = xy[h.vertex_group_mask("eyes"), 1].mean()
    unit = max(1, np.ptp(xy[h.vertex_group_mask("hockey_mask"), 0]))
    length = (np.percentile(y, 98) - eyes) / unit
    fullness = np.ptp(x) / unit
    style = (
        "long"
        if length > 0.85
        else "medium"
        if length > 0.43
        else "pixie"
        if fullness > 1.3 or length > 0.23
        else "crop"
    )
    rgb = np.median(source[observed], axis=0).clip(22, 225).astype(int)
    if rgb[2] > rgb[0] * 1.3:
        rgb = (0.32 * rgb + 0.68 * np.mean(rgb)).astype(int)
    return dict(
        style=style,
        color="#%02x%02x%02x" % tuple(rgb),
        line=round(float(np.clip(1000 * cutoff - 362, -10, 12))),
    )


def infer(rgb, seg):
    """Image evidence, not a reconstruction of occluded hair or curl depth."""
    import cv2

    face = seg[:, :, 3] > 0.6
    hair = seg[:, :, 1] > 0.52
    fy, fx = np.where(face)
    y, x = np.where(hair)
    if len(y) < 150 or len(fy) < 100:
        return dict(length_class="unknown", settings={}, evidence="insufficient mask")
    x0, x1 = np.percentile(fx, [2, 98])
    y0, y1 = np.percentile(fy, [2, 98])
    cx = 0.5 * (x0 + x1)
    w = max(1.0, x1 - x0)
    height = max(1.0, y1 - y0)
    Y, X = np.indices(hair.shape)
    X = (X - cx) / w
    Y = (Y - y0) / height

    def share(m):
        return float(hair[m].mean()) if m.any() else 0.0

    reach = (np.percentile(y, 98) - y0) / height
    length = "long" if reach > 1.09 else "medium" if reach > 0.74 else "short"
    ear = share((abs(X) > 0.49) & (abs(X) < 0.69) & (Y > 0.31) & (Y < 0.73))
    fringe = share((abs(X) < 0.33) & (Y > -0.01) & (Y < 0.16))
    central = (Y > -0.28) & (Y < 0.07) & (abs(X) < 0.39)
    mass = (hair & central).sum(0)
    available = central.sum(0)
    profile = cv2.GaussianBlur(
        (mass / np.maximum(1, available))[None, :], (0, 0), max(1, w * 0.03)
    )[0]
    profile[available == 0] = 2
    part = (
        (profile.argmin() - cx) / w
        if available.any() and profile[available > 0].std() > 0.07
        else 0
    )
    # Structure tensor orientation and change of direction along segmented strands.
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype("f")
    dx = cv2.Sobel(gray, cv2.CV_32F, 1, 0)
    dy = cv2.Sobel(gray, cv2.CV_32F, 0, 1)

    def smooth(a):
        return cv2.GaussianBlur(a, (0, 0), max(1.0, w * 0.016))

    direction = np.arctan2(smooth(2 * dx * dy), smooth(dx * dx - dy * dy))
    region = hair & (Y < 0.9)
    off = max(2, int(w * 0.05))
    active = region[off:] & region[:-off]
    diff = direction[off:] - direction[:-off]
    curl = float(np.mean(1 - np.cos(diff[active]))) if active.any() else 0
    flow = float(np.mean(np.sin(direction[region]))) if region.any() else 0
    width = (np.percentile(x, 98) - np.percentile(x, 2)) / w
    color = np.median(rgb[hair], axis=0).clip(18, 235).astype(int)
    settings = dict(
        ear=round(100 * ear),
        fringe=round(min(90, max(0, fringe - 0.12) * 130)),
        part=round(np.clip(150 * part, -80, 80)),
        direction=round(25 + flow * 48),
        volume=round(np.clip(94 + 35 * (width - 1.25), 74, 135)),
    )
    # Compare outer forehead patches: a side sweep can miss the centre entirely.
    left, right = [
        share((X * side > 0.15) & (X * side < 0.46) & (Y > -0.01) & (Y < 0.17))
        for side in (-1, 1)
    ]
    cropped = bool(y.max() >= len(hair) - 3)
    ends = []
    for side in (-1, 1):
        fall = Y[hair & (X * side > 0.42) & (X * side < 1.2)]
        if fall.size > 0.045 * w * height:
            ends.append(np.percentile(fall, 98))
    shoulder = bool(
        not cropped
        and len(ends) == 2
        and min(ends) > 1.08
        and max(ends) < 1.46
        and abs(ends[0] - ends[1]) < 0.21
    )
    if max(left, right) > 0.38 and abs(left - right) > 0.24 and fringe < 0.6:
        side = -1 if left > right else 1
        settings.update(
            fringeMode="swept",
            fringeDirection=50 * side,
            part=-55 * side,
            fringe=round(min(96, 65 + max(left, right) * 40)),
            bangs=108,
        )
    texture = "curly" if curl > 0.54 else "wavy" if curl > 0.27 else "straight"
    return dict(
        length_class=length,
        settings=settings,
        color="#%02x%02x%02x" % tuple(color),
        texture=texture,
        turn_score=round(curl, 3),
        evidence="visible mask + gradient directions; inferred geometry",
        cropped=cropped,
        shoulder_length=shoulder,
    )


def suggestion(rgb, seg):
    data = infer(rgb, seg)
    size = data["length_class"]
    if size == "unknown":
        return data
    style = {
        "long": ["long", "longWavy", "longCurly"],
        "medium": ["medium", "wavy", "mediumCurly"],
        "short": ["crop", "shortWavy", "shortCurly"],
    }[size][["straight", "wavy", "curly"].index(data["texture"])]
    settings = data["settings"]
    if (
        data["shoulder_length"]
        and settings.get("fringeMode") == "swept"
        and data["texture"] != "curly"
    ):
        style = "softBob"
        settings.update(wavelength=150, volume=min(104, settings["volume"]))
    data["style"] = style
    return data
