"""Camera-space hidden surface removal and inverse mapping to UDIM 1001."""

import numpy as np
import cv2
from numba import njit
from scipy.ndimage import distance_transform_edt
from PIL import Image
from .fit import shapes
from .appearance import balance, lighting, segment, reduce_cast, iris_color


@njit(cache=True)
def raster(tris, w, h, perspective):
    z = np.full((h, w), np.inf, np.float32)
    ids = np.full((h, w), -1, np.int32)
    bary = np.zeros((h, w, 3), np.float32)
    for i in range(len(tris)):
        a, b, c = tris[i, 0], tris[i, 1], tris[i, 2]
        if min(a[2], b[2], c[2]) <= 0:
            continue
        bx, by = b[0] - a[0], b[1] - a[1]
        cx, cy = c[0] - a[0], c[1] - a[1]
        det = bx * cy - cx * by
        if abs(det) < 1e-10:
            continue
        for y in range(
            max(0, int(np.ceil(min(a[1], b[1], c[1])))),
            min(h, int(max(a[1], b[1], c[1])) + 1),
        ):
            for x in range(
                max(0, int(np.ceil(min(a[0], b[0], c[0])))),
                min(w, int(max(a[0], b[0], c[0])) + 1),
            ):
                v = ((x - a[0]) * cy - (y - a[1]) * cx) / det
                t = (bx * (y - a[1]) - by * (x - a[0])) / det
                u = 1 - v - t
                if min(u, v, t) < -1e-6:
                    continue
                depth = 1 / (u / a[2] + v / b[2] + t / c[2]) if perspective else 1.0
                if depth < z[y, x]:
                    z[y, x] = depth
                    ids[y, x] = i
                    bary[y, x, 0] = u
                    bary[y, x, 1] = v
                    bary[y, x, 2] = t
    return z, ids, bary


def local_uv(h, tile):
    uv = h.triangle_uvs_udim[h.triangle_udim_tiles == tile].copy()
    uv[:, :, 0] -= tile - 1001
    uv[:, :, 1] = 1 - uv[:, :, 1]
    return uv


def confidence_field(visible, incidence, hair, stretch, skin):
    def ramp(x, a, b):
        u = np.clip((x - a) / (b - a), 0, 1)
        return u * u * (3 - 2 * u)

    return (
        visible
        * ramp(incidence, 0.24, 0.63)
        * ramp(hair, 0.24, 0.02)
        * ramp(stretch, 0.055, 0.34)
        * ramp(skin, 0.41, 0.82)
    )


def fringe_tips(grey, hair, size_px):
    # Horizontal closing isolates narrow vertical locks, unlike the round
    # blackhat which also responds to an entire eyebrow. Restrict it to the
    # immediate vicinity of hair in the source camera, not an atlas rectangle.
    width = max(3, round(size_px * 0.55) | 1)
    dark = cv2.morphologyEx(grey, cv2.MORPH_BLACKHAT, np.ones((1, width), np.uint8))
    nearby = cv2.dilate(hair, np.ones((size_px, size_px), np.uint8))
    return np.clip((dark.astype(np.float32) - 5) / 38, 0, 1) * np.clip(
        (nearby - 0.08) / 0.25, 0, 1
    )


def projection_quality(uv, pixels):
    # Ratio of minor/major singular values of d(image)/d(atlas).
    du = uv[:, 1:] - uv[:, :1]
    dp = pixels[:, 1:] - pixels[:, :1]
    jac = np.linalg.pinv(du) @ dp
    lengths = np.linalg.svd(jac, compute_uv=False)
    return lengths[:, 1] / np.maximum(lengths[:, 0], 1e-6)


def stitch(filled, uv, faces, inside, score, d):
    # Pair UV copies by original vertex ID, never by accidental atlas proximity.
    rows = np.unique(np.column_stack([faces.ravel(), uv.reshape(-1, 2)]), axis=0)
    ids = rows[:, 0].astype(int)
    split = np.bincount(ids)[ids] > 1
    ids = ids[split]
    x, y = np.rint(rows[split, 1:]).astype(int).clip(0, len(inside) - 1).T
    nearest = distance_transform_edt(
        ~inside, return_distances=False, return_indices=True
    )
    y, x = nearest[:, y, x]
    w = 0.15 + score[y, x]
    vals = filled[y, x]
    count = np.bincount(ids, weights=w)
    avg = np.stack(
        [np.bincount(ids, weights=w * c)[ids] / count[ids] for c in vals.T], axis=1
    )
    mask = np.zeros_like(score)
    mask[y, x] = 1
    delta = np.zeros_like(filled)
    delta[y, x] = avg - vals
    dist, idx = distance_transform_edt(mask == 0, return_indices=True)
    filled += delta[tuple(idx)] * np.clip(1 - dist[..., None] / 4, 0, 1)
    diagnostic = filled.clip(0, 255).astype("uint8")
    diagnostic[dist < 1.6] = [0, 255, 190]
    Image.fromarray(diagnostic).save(d / "seams.png")
    return filled[tuple(nearest)]


def bake(d, size=1024):
    h, _ = shapes()
    with np.load(d / "fit.npz") as data:
        v, K, E = data["posed"], data["K"], data["E"]
    img = np.asarray(Image.open(d / "portrait.png"))
    H, W = img.shape[:2]
    cam = v @ E[:3, :3].T + E[:3, 3]
    if np.min(cam[:, 2]) <= 0:
        raise ValueError("Head behind camera; retry with refinement")

    def project(p):
        q = p @ K.T
        return q[:, :2] / q[:, 2:]

    xy = project(cam)
    scale = min(3, 2048 / max(W, H))
    screen = np.column_stack(((xy + 0.5) * scale - 0.5, cam[:, 2]))
    depth, near, unused = raster(
        screen[h.triangles], round(W * scale), round(H * scale), True
    )
    del unused
    skin = h.triangle_udim_tiles == 1001
    faces = h.triangles[skin]
    uv = local_uv(h, 1001) * size - 0.5
    tri = np.concatenate((uv, np.ones((*uv.shape[:2], 1), np.float32)), axis=2)
    _, ids, bary = raster(tri, size, size, False)
    inside = ids >= 0
    corners = faces[ids[inside]]
    weights = bary[inside]

    def interp(arr):
        return np.einsum("ij,ijk->ik", weights, arr[corners])

    p = interp(cam)
    q = project(p)
    normal = interp(h.compute_vertex_normals(v) @ E[:3, :3].T)
    facing = -np.sum(normal * p, axis=1) / np.linalg.norm(p, axis=1)
    x, y = np.rint((q + 0.5) * scale - 0.5).astype(int).T
    z = depth[y.clip(0, depth.shape[0] - 1), x.clip(0, depth.shape[1] - 1)]
    ok = (
        (q[:, 0] >= 0)
        & (q[:, 0] < W - 1)
        & (q[:, 1] >= 0)
        & (q[:, 1] < H - 1)
        & (np.abs(z - p[:, 2]) < 0.0025)
        & (facing > 0.24)
    )

    def group(*names):
        return (h.vertex_group_mask(*names)[corners] * weights).sum(1) > 0.5

    # Do not project the open mouth or the portrait background onto the neck.
    mouth = group("mouth_sock")
    face = group("hockey_mask")
    forehead = group("forehead_region")
    line_of_sight = ok.copy()
    ok &= ~mouth & (
        face
        | forehead
        | group("left_temple_region", "right_temple_region", "chin_region")
    )
    qfull = np.zeros((size, size, 2), np.float32)
    qfull[inside] = q
    raw = cv2.remap(img, qfull, None, cv2.INTER_LINEAR)
    semantic = segment(img)
    palette = np.array(
        [
            [19, 22, 32],
            [130, 92, 198],
            [99, 128, 168],
            [68, 218, 180],
            [242, 142, 88],
            [162, 154, 129],
        ],
        np.uint8,
    )
    Image.fromarray(palette[semantic.argmax(-1)]).save(d / "segmentation.png")
    hair, skin_prob = cv2.remap(semantic[:, :, [1, 3]], qfull, None, cv2.INTER_LINEAR)[
        inside
    ].T
    canonical = interp(h.template_vertex_positions)
    width, height, front = abs(canonical[:, 0]), canonical[:, 1], canonical[:, 2]
    ok |= line_of_sight & (skin_prob > 0.68) & (height > 0.19) & (front > 0.04) & ~mouth
    quality = projection_quality(uv, xy[faces])[ids[inside]]
    # Protect the silhouette against mixing with background, clothing and flyaways.
    hair_edge = cv2.dilate(semantic[:, :, 1], np.ones((5, 5), np.uint8))
    contamination = cv2.remap(hair_edge, qfull, None, cv2.INTER_LINEAR)[inside]
    score = confidence_field(ok, facing, contamination, quality, skin_prob)
    score *= np.clip((height - 0.181) / 0.023, 0, 1)
    # Reject thin dark strands missed by the coarse semantic model outside the brows.
    grey = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    size_px = max(5, int(np.ptp(xy[h.vertex_group_mask("hockey_mask"), 0]) * 0.045) | 1)
    strand = cv2.morphologyEx(
        grey,
        cv2.MORPH_BLACKHAT,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size_px, size_px)),
    )
    risk = (forehead | (width > 0.046)) & ~group(
        "left_brow_region", "right_brow_region"
    )
    score *= 1 - risk * np.clip(
        (cv2.remap(strand, qfull, None, cv2.INTER_LINEAR)[inside].astype(float) - 28)
        / 38,
        0,
        1,
    )
    upper_face = (height > 0.31) & (front > 0.04)
    tips = fringe_tips(grey, semantic[:, :, 1], size_px)
    # Remove only the narrow dark component at a fringe tip. Opening holes
    # in the brow confidence mask would also erode the adjacent eyebrow.
    tip_mask = upper_face * cv2.remap(tips, qfull, None, cv2.INTER_LINEAR)[inside]
    # Feather uncertain boundaries into the interior; a single high-scoring pixel
    # on the wrong side of a segmented strand must not seed the completion.
    candidates = np.zeros_like(inside, dtype=np.uint8)
    candidates[inside] = score > 0.28
    margin = cv2.distanceTransform(candidates, cv2.DIST_L2, 3)[inside]
    score *= np.where(
        risk | (height > 0.335) | (upper_face & (width < 0.012)),
        np.clip(margin / (size * 0.012), 0, 1),
        1,
    )
    ok = score > 0.1
    source = raw[inside].astype(np.float32)
    source += (tip_mask * (score > 0) * 38)[:, None]
    cheek = ok & group(
        "left_cheek_region",
        "right_cheek_region",
        "left_zygomatic_region",
        "right_zygomatic_region",
    )
    if cheek.sum() < 100 or ok.sum() < 2000:
        raise ValueError(
            "Not enough visible facial skin. Use a frontal photo and refine."
        )
    centres = []
    for side in ("left", "right"):
        patch = ok & group(side + "_cheek_region", side + "_infraorbital_region")
        if patch.sum() > 60:
            centres.append(np.median(raw[inside][patch], axis=0))
    tone = (
        np.mean(centres, axis=0).astype(np.float32)
        if centres
        else np.median(raw[inside][cheek], axis=0).astype(np.float32)
    )
    sample = ok & (
        cheek
        | forehead
        | group("left_infraorbital_region", "right_infraorbital_region", "chin_region")
    )
    # Separate low-frequency illumination from details; retain observed pigmentation.
    gains = balance(tone)
    corrected = lighting(source, sample, canonical, tone) * gains
    tone *= gains
    if gains[0] > 1.09:
        tint_adjust = np.array([1.028, 1, 0.91], dtype=np.float32)
        tone *= tint_adjust
        corrected *= tint_adjust
    projected = np.zeros((size, size, 3), np.float32)
    projected[inside] = corrected
    support = np.zeros_like(inside)
    support[inside] = ok
    corrected = reduce_cast(projected, support, tone)[inside]
    # Lift hard, baked-in eye socket shadows but retain brows and fine contrast.
    orbital = group(
        "left_orbital_region",
        "right_orbital_region",
        "left_brow_region",
        "right_brow_region",
    )
    shadow = np.clip(1 - corrected.mean(1) / max(1, tone.mean()), 0, 1)
    corrected += tone[None, :] * (0.16 * orbital * shadow)[:, None]
    confidence = np.zeros_like(inside, dtype=np.float32)
    confidence[inside] = score
    # Preserve high-frequency pigment. Attenuate only broad lighting extremes.
    projected[inside] = corrected

    def blur(a, r):
        return cv2.GaussianBlur(a, (0, 0), r)

    field = blur(projected * confidence[..., None], size * 0.019) / np.maximum(
        0.001, blur(confidence, size * 0.019)[..., None]
    )
    shift = field[inside] - tone
    chroma = shift - shift.mean(axis=1, keepdims=True)
    corrected -= np.clip(0.26 * shift + 0.32 * chroma, -29, 29)
    # Strong split-color studio light: suppress chromatic outliers around the
    # local cheek tone without blurring the luminance of pores and eyelashes.
    residue = corrected - tone
    tint = residue - residue.mean(1, keepdims=True)
    cast = np.clip((np.percentile(np.ptp(tint[cheek], axis=1), 85) - 17) / 24, 0, 1)
    cast = max(cast, min(1, abs(gains[0] - 1) * 7))
    corrected -= (
        tint * (0.21 + 0.68 * cast) * np.clip(np.ptp(tint, axis=1) / 22, 0, 1)[:, None]
    )
    # Foreground strands can also be strongly backlit. Detect narrow chromatic
    # ridges crossing the cheeks, excluding the lips, lids and eyebrows.
    red = (img[:, :, 0].astype(float) - img[:, :, 2] + 255).astype(np.float32)
    deviations = abs(red - cv2.GaussianBlur(red, (0, 0), size_px * 0.26))
    edge = cv2.remap(deviations, qfull, None, cv2.INTER_LINEAR)[inside]
    outer = (
        (width > 0.027)
        & (height < 0.294)
        & ~group("upper_lip_region", "lower_lip_region")
    )
    score *= 1 - outer * np.clip((edge - 10) / 20, 0, 1)
    corrected[outer] -= (
        0.33
        * (corrected[outer] - tone)
        * np.clip((edge[outer] - 5) / 16, 0, 1)[:, None]
    )
    boundary = (height > 0.338) | (width > 0.057)
    score *= 1 - boundary * np.clip(
        (tone.mean() - corrected.mean(1) - 13) / 37, 0, 0.98
    )
    confidence[inside] = score
    Image.fromarray((confidence * 255).astype("uint8")).save(d / "confidence.png")
    # Sample the fitted iris rings, not the pupil. Use bounded linear albedo.
    iris, observed_iris = iris_color(
        img,
        screen[h.vertex_group_mask("irises", "-pupils")],
        near,
        h.triangle_udim_tiles,
        scale,
        gains,
    )
    np.save(d / "iris.npy", iris)
    visible = np.zeros_like(inside)
    visible[inside] = score > 0.38
    # Edge-aware completion in canonical 3-D cells: no transfer between
    # adjacent UV islands or copying sharp beard/eyebrow edges into the neck.
    from scipy.spatial import cKDTree

    cells, inv = np.unique(
        np.floor(canonical / 0.003).astype(int), axis=0, return_inverse=True
    )
    inv = inv.ravel()
    mass = np.bincount(inv, weights=score)
    avg = np.stack(
        [
            np.bincount(inv, weights=score * c) / np.maximum(mass, 0.001)
            for c in corrected.T
        ],
        axis=1,
    )
    active = mass > 2
    dist, idx = cKDTree(cells[active]).query(cells, k=12)
    close = avg[active][idx]
    diff = np.linalg.norm(close - tone, axis=2)
    weight = np.exp(-dist * 0.48 - diff / 55)
    smooth = (close * weight[..., None]).sum(1) / np.maximum(
        weight.sum(1, keepdims=True), 1e-8
    )
    # Continue low-frequency cheek illumination over the temples and ears.
    completion = tone + (smooth - tone) * np.exp(-dist[:, :1] / 8)
    completion += np.exp(-(((cells[:, 1:2] * 0.003 - 0.336) / 0.066) ** 2)) * np.clip(
        tone.mean() * 0.09, 0, 13
    )
    filled = np.zeros_like(projected)
    filled[inside] = corrected * score[:, None] + completion[inv] * (1 - score[:, None])
    sock = np.zeros_like(visible)
    sock[inside] = mouth
    filled[sock] = [62, 23, 26]
    # Hair is a separate, optional surface color layer. Never change GNM topology.
    scalp = group("skin_exterior") & ~group("ears") & (height > 0.238)
    safe = scalp & (
        (height > 0.332) | ((width > 0.055) & (height > 0.275)) | (front < 0.04)
    )
    observed = safe & line_of_sight & (hair > 0.55)
    cutoff = None
    alpha = np.zeros_like(height)
    if np.count_nonzero(observed & (height > 0.345)) > 80:
        # Hair statistics are exported separately from skin.
        top = observed & (front > 0.065) & (width < 0.046)
        cutoff = float(np.percentile(height[top], 6)) if top.sum() > 100 else 0.365
        # When hidden, taper from measured hairline toward nape; no claim to infer style.
        rear = np.clip((0.105 - front) / 0.13, 0, 1)
        envelope = np.clip(
            (height - cutoff + 0.126 * rear + 0.025 * (width / 0.075) ** 2) / 0.009
            + 0.5,
            0,
            1,
        )
        hair_conf = line_of_sight * np.clip((facing - 0.25) / 0.28, 0, 1)
        alpha = safe * (
            hair_conf * np.clip((hair - 0.29) / 0.42, 0, 1) + (1 - hair_conf) * envelope
        )
    layer = np.zeros_like(inside, dtype=np.uint8)
    layer[inside] = (alpha * 255).astype("uint8")
    Image.fromarray(layer).save(d / "hair.png")
    # Dilate the completed islands a few texels into unused UV space for mipmaps.
    filled = stitch(filled, uv, faces, inside, confidence, d)
    mask = np.zeros(raw.shape, np.uint8)
    mask[inside] = [122, 60, 55]
    mask[visible] = [90, 229, 182]
    Image.fromarray(filled.clip(0, 255).astype("uint8")).save(d / "skin.png")
    Image.fromarray(mask).save(d / "coverage.png")
    from .scalp import estimate
    import json

    hair_fit = estimate(semantic, source, observed, cutoff, xy, h)
    from .scalp import suggestion

    evidence = suggestion(img, semantic)
    if hair_fit["style"] != "bald" and "style" in evidence:
        hair_fit.update(style=evidence["style"], settings=evidence["settings"])
    hair_fit["estimate"] = evidence
    (d / "hair.json").write_text(json.dumps(hair_fit))
    return dict(
        hair_fit=hair_fit,
        diagnostics=2,
        coverage=float(visible.sum() / inside.sum()),
        tone=tone.tolist(),
        observed_hair=int(observed.sum()),
        observed_iris=observed_iris,
        color_gains=gains.tolist(),
        iris=iris.tolist(),
    )


def fuse(d):
    # Separate z-buffers and confidence per view. Give priority to the hero view.
    def load(path):
        return (
            np.asarray(Image.open(path / "skin.png"), float),
            np.asarray(Image.open(path / "confidence.png"), float) / 255,
        )

    rgb, w = load(d)
    total = np.zeros_like(rgb)
    mass = np.zeros_like(w)
    support = np.zeros_like(w)
    confidence = w.copy()
    mask = np.array(Image.open(d / "coverage.png"))
    inside = mask.any(-1)
    for path in sorted(d.glob("view-?")):
        bake(path)
        c, p = load(path)
        common = (w > 0.6) & (p > 0.6)
        if common.sum() > 128:
            c += np.clip(np.median(rgb[common] - c[common], axis=0), -35, 35)
        # Do not normalize a lone, uncertain side sample to full opacity.
        # Feather its support, not the skin pixels: a hard occlusion boundary
        # should fade into the completed hero without blurring facial detail.
        margin = cv2.distanceTransform((p > 0.38).astype(np.uint8), cv2.DIST_L2, 5)
        t = np.clip(margin / (len(w) * 0.035), 0, 1)
        weight = p**2 * t**2 * (3 - 2 * t)
        total += (c - rgb) * weight[..., None]
        mass += weight
        support = np.maximum(support, weight)
        confidence = np.maximum(confidence, p)
    alpha = support * (1 - w)
    rgb += total * (alpha / np.maximum(mass, 1e-8))[..., None]
    valid = confidence > 0.38
    mask[valid] = [90, 229, 182]
    for name, pixels in [
        ("coverage", mask),
        ("confidence", 255 * confidence),
        ("skin", rgb),
    ]:
        Image.fromarray(pixels.clip(0, 255).astype("uint8")).save(d / (name + ".png"))
    return float(valid.sum() / inside.sum())
