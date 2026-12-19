"""Semantic editing via the exact HEAD V4 anatomical measurement Jacobian."""

from functools import lru_cache
import json
import shutil
import numpy as np
from .fit import shapes
from .worker import write
from .fidelity import evaluate


@lru_cache
def definitions():
    h, _ = shapes()
    v = h.template_vertex_positions * 1000
    B = h.vertex_identity_basis * 1000
    # Signed patch means, mirrored in subject space. Coordinates locate template
    # landmarks only, never targets for the subject. Rows are mm / coefficient.
    skin = h.vertex_group_indices("skin_exterior")
    rows = {}

    def patch(x, y, z, axis, side=0):
        def half(s):
            dist = np.linalg.norm(v[skin] - [s * x, y, z], axis=1)
            ids = skin[np.argsort(dist)[:6]]
            return B[:, ids, axis].mean(1).astype(float)

        if side:
            return half(side)
        return (half(1) + (-1 if axis == 0 else 1) * half(-1)) / 2

    def W(*p):
        return patch(*p, 0) * 2

    def Y(*p):
        return patch(*p, 1)

    def Z(*p):
        return patch(*p, 2)

    def group(title, m):
        for key, val in m.items():
            rows[key] = (title, val)

    temple = (70, 300, 65)
    cheek = (64, 276, 94)
    jaw = (57, 222, 70)
    chin = (0, 184, 115)
    tip = (0, 267, 147)
    lip = (0, 232, 133)
    bridge = (0, 294, 129)
    brow = (26, 320, 115)
    fore = (0, 355, 111)
    corner = (24, 232, 118)
    top = (0, 238, 135)
    bottom = (0, 226, 133)
    upper = W(*temple)
    lower = W(*jaw)
    wide = (W(*cheek) + upper + lower) / 3
    height = Y(*fore) - Y(*chin)
    base = Z(*temple)
    full = Z(38, 249, 114) - base
    group(
        "Face",
        {
            "Face width": wide,
            "Face height": height,
            "Width / height": wide - 0.8 * height,
            "Upper face width": upper,
            "Lower face width": lower,
            "Facial depth": Z(*bridge) - Z(0, 296, -80),
            "Ovalness": W(*cheek) - 0.5 * (lower + upper),
            "Angularity": lower - 0.5 * (W(*cheek) + W(35, 196, 98)),
            "Facial fullness": full + W(58, 247, 90) * 0.25,
        },
    )
    group(
        "Cheeks",
        {
            "Cheek volume": Z(40, 261, 116) - Z(50, 283, 108) + 0.2 * W(55, 254, 96),
            "Cheek width": W(*cheek),
            "Cheekbone height": Y(*cheek) - Y(*lip),
            "Cheekbone prominence": Z(54, 277, 109) - base,
            "Sub-cheek hollowing": Z(54, 277, 109) - Z(47, 247, 104),
            "Lower cheek fullness": Z(38, 222, 110) - Z(*jaw),
            "Cheek asymmetry": patch(40, 254, 112, 2, 1) - patch(40, 254, 112, 2, -1),
        },
    )
    group(
        "Jaw",
        {
            "Jaw width": W(60, 230, 59),
            "Jaw angle": Y(*jaw) - Y(*chin),
            "Jaw definition": lower - W(59, 243, 79),
            "Jaw depth": Z(*jaw) - base,
            "Mandibular prominence": Z(30, 203, 111) - Z(26, 250, 124),
        },
    )
    group(
        "Chin",
        {
            "Chin width": W(23, 196, 114),
            "Chin height": Y(*bottom) - Y(*chin),
            "Chin projection": Z(0, 199, 129) - Z(*bottom),
            "Chin roundness": Z(19, 198, 120) - Z(0, 199, 129),
            "Chin pointedness": Y(17, 189, 111) - Y(*chin),
            "Chin indentation": (Z(0, 198, 128) + Z(*bottom)) / 2 - Z(0, 213, 122),
        },
    )
    group(
        "Nose",
        {
            "Nose length": Y(*bridge) - Y(0, 253, 133),
            "Nose width": W(21, 263, 124),
            "Bridge height": Z(*bridge) - Z(17, 294, 115),
            "Bridge width": W(10, 284, 128),
            "Tip projection": Z(*tip) - Z(*bridge),
            "Tip rotation": Y(*tip) - Y(15, 259, 129),
            "Nostril width": W(15, 258, 128),
        },
    )
    eye = h.joint_identity_basis
    group(
        "Eyes",
        {
            "Eye size": W(47, 301, 109) - W(15, 301, 116),
            "Eye separation": (eye[:, 2, 0] - eye[:, 3, 0]) * 1000,
            "Eye height": eye[:, 2:, 1].mean(1) * 1000 - Y(*lip),
            "Eye depth": eye[:, 2:, 2].mean(1) * 1000 - Z(*brow),
            "Eye inclination": Y(47, 301, 109) - Y(15, 301, 116),
            "Eyelid opening": Y(31, 309, 115) - Y(31, 296, 115),
        },
    )
    group(
        "Mouth",
        {
            "Mouth width": W(*corner),
            "Upper lip fullness": Y(*top) - Y(*lip),
            "Lower lip fullness": Y(*lip) - Y(*bottom),
            "Lip projection": Z(*lip) - Z(*corner),
            "Philtrum length": Y(0, 253, 133) - Y(*top),
            "Mouth corner height": Y(*corner) - Y(*lip),
        },
    )
    group(
        "Forehead",
        {
            "Forehead height": Y(*fore) - Y(*brow),
            "Forehead width": W(59, 343, 83),
            "Temple width": W(71, 287, 65),
            "Forehead curvature": Z(0, 340, 122) - (Z(*fore) + Z(*bridge)) / 2,
            "Brow ridge": Z(*brow) - Z(26, 347, 109),
        },
    )
    return rows


@lru_cache
def directions():
    J = np.stack([r for _, r in definitions().values()])
    J /= np.maximum(np.linalg.norm(J, axis=1, keepdims=True), 1e-10)
    # Damped inverse: minimize leakage into other rows and displacement from fit.
    D = np.linalg.solve(J @ J.T + 0.28 * np.eye(len(J)), J)
    return D / np.linalg.norm(D, axis=1, keepdims=True)


def solve(origin, settings):
    if set(settings) - definitions().keys() or any(
        not np.isfinite(x) or abs(x) > 100 for x in settings.values()
    ):
        raise ValueError("Unknown or invalid morphology control")
    delta = np.array([settings.get(k, 0) for k in definitions()]) @ directions() * 0.034
    delta *= min(1, 6 / max(1e-8, np.linalg.norm(delta)))
    h, _ = shapes()
    dist = np.linalg.norm(
        h(identity=origin + delta.astype("f")) - h(identity=origin), axis=1
    ).max()
    delta *= min(1, 0.011 / max(1e-8, dist))
    return (origin + delta).astype("f")


def edited(src, settings):
    h, _ = shapes()
    a = dict(np.load(src / "fit.npz"))
    original = a.get("original_identity", a["identity"])
    identity = solve(original, settings)
    a.update(
        original_identity=original,
        identity=identity,
        neutral=h(identity=identity),
        posed=evaluate(h, a, identity),
    )
    return a


def save(src, d, settings, name):
    from .glb import export
    from .app import appearance

    folder = appearance(src)
    info = json.loads((folder / "info.json").read_text())
    a = edited(src, settings)
    np.savez(d / "fit.npz", **a)
    shutil.copyfile(src / "portrait.png", d / "portrait.png")
    for ext in ("*.png", "hair.json", "iris.npy"):
        for path in folder.glob(ext):
            if path.name != "portrait.png":
                shutil.copyfile(path, d / path.name)
    export(d)
    info.update(
        id=d.name,
        name=name,
        morphology=settings,
        parent=src.name,
        model="GNM HEAD V4",
        topology=shapes()[0].num_vertices,
        reused_fit=True,
    )
    write(d / "info.json", info)
    return dict(id=d.name)


def encode(x):
    import base64

    return base64.b64encode(np.asarray(x, dtype="<f4").tobytes()).decode()


def handle(action, src=None, settings=None, d=None, name=None):
    if action == "schema":
        return {k: g for k, (g, _) in definitions().items()}
    if action == "hair":
        from PIL import Image
        from .scalp import suggestion
        from .appearance import segment

        rgb = np.asarray(Image.open(src / "portrait.png"))
        return suggestion(rgb, segment(rgb))
    if action == "save":
        return save(src, d, settings, name)
    from .scalp import surface
    from .contact import limits

    h, x = shapes()
    a = edited(src, settings)
    v = a["neutral"]
    if action == "compare":
        from .compare import compare

        return compare(src, a)
    return dict(
        points=encode(v),
        normals=encode(h.compute_vertex_normals(v)),
        joints=h.joint_positions_bind_pose(a["identity"]).tolist(),
        scalp=surface(h, v),
        caps=limits(h, x, v),
    )
