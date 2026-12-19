"""Identity-specific GLB with named OpenXR morphs and GNM linear skinning."""

import struct
import json
from pathlib import Path
import numpy as np
from .fit import shapes
from .texture import local_uv
from .appearance import eye_tile
from PIL import Image


class Binary:
    def __init__(self):
        self.data = bytearray()
        self.views = []
        self.accessors = []

    def view(self, data):
        self.views.append(
            dict(buffer=0, byteOffset=len(self.data), byteLength=len(data))
        )
        self.data.extend(data)
        self.data.extend(bytes(-len(data) % 4))
        return len(self.views) - 1

    def array(self, arr, dtype="<f4", bounds=False):
        a = np.asarray(arr, dtype=dtype).reshape(len(arr), -1)
        at = dict(
            bufferView=self.view(a.tobytes()),
            count=len(a),
            componentType={"<f4": 5126, "<u2": 5123, "u1": 5121}[dtype],
            type={1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4"}[a.shape[1]],
        )
        if a.shape[1] != 16:
            self.views[-1]["target"] = 34963 if dtype == "<u2" else 34962
        if bounds:
            at.update(min=a.min(0).tolist(), max=a.max(0).tolist())
        self.accessors.append(at)
        return len(self.accessors) - 1

    def save(self, path, **doc):
        doc.update(
            asset=dict(
                version="2.0",
                generator="GNM Avatar Studio",
                copyright="GNM © Google LLC, Apache-2.0. Portrait rights retained by owner.",
            ),
            buffers=[dict(byteLength=len(self.data))],
            bufferViews=self.views,
            accessors=self.accessors,
        )
        raw = json.dumps(
            doc, ensure_ascii=True, separators=(",", ":"), allow_nan=False
        ).encode()
        raw += b" " * (-len(raw) % 4)
        with path.open("wb") as f:
            f.write(
                struct.pack(
                    "<4sIII4s",
                    b"glTF",
                    2,
                    28 + len(raw) + len(self.data),
                    len(raw),
                    b"JSON",
                )
            )
            f.write(raw)
            f.write(struct.pack("<I4s", len(self.data), b"BIN\0"))
            f.write(self.data)


def anatomy(h):
    for tile, label in enumerate(
        ["Skin", "Iris L", "Cornea L", "Iris R", "Cornea R", "Dentition", "Tongue"],
        1001,
    ):
        sel = h.triangle_udim_tiles == tile
        if tile in (1002, 1004):
            iris = h.vertex_group_mask("irises")[h.triangles].sum(1) >= 2
            yield tile, label, sel & iris
            yield tile, label.replace("Iris", "Sclera"), sel & ~iris
        elif tile == 1006:
            crown = h.vertex_group_mask("teeth")[h.triangles].all(1)
            yield tile, "Enamel", sel & crown
            yield tile, "Gums", sel & ~crown
        else:
            yield tile, label, sel


def export(d):
    h, x = shapes()
    b = Binary()
    with np.load(d / "fit.npz") as data:
        v = data["neutral"]
        j = h.joint_positions_bind_pose(data["identity"])
    if np.any(h.pose_correctives_regressor) or h.joint_names != [
        "neck",
        "head",
        "left_eye",
        "right_eye",
    ]:
        raise ValueError("This rig requires a different pose solver")
    nodes = [dict(name="Portrait", skin=0, mesh=0)]
    for i, name in enumerate(h.joint_names):
        parent = int(h.joint_parent_indices[i])
        node = dict(
            name=name, translation=(j[i] if parent < 0 else j[i] - j[parent]).tolist()
        )
        if parent >= 0:
            nodes[parent + 1].setdefault("children", []).append(i + 1)
        nodes.append(node)
    from .scalp import surface
    from .contact import limits

    if (d / "hair.json").is_file():
        nodes[2]["extras"] = dict(
            smileLimits=limits(h, x, v),
            scalp=surface(h, v),
            hair=json.loads((d / "hair.json").read_text()),
        )
    inv = np.tile(np.eye(4), (4, 1, 1))
    inv[:, 3, :3] = -j
    rig = dict(skeleton=1, joints=[1, 2, 3, 4], inverseBindMatrices=b.array(inv))
    normals = h.compute_vertex_normals(v)
    deltas = x.expression_basis
    dn = np.stack([h.compute_vertex_normals(v + delta) - normals for delta in deltas])
    names = list(x.expression_names)
    if names != json.loads(Path(__file__).with_name("channels.json").read_text()):
        raise ValueError("Unexpected OpenXR channel order")
    mesh = dict(
        name="GNM V4",
        extras=dict(targetNames=names),
        primitives=[],
        weights=[0.0] * len(names),
    )
    mats = []
    # Progressive oral cavity occlusion from anatomical anterior depth, in metres.
    # Use template coordinates to avoid changes with head size or mouth opening.
    z = h.template_vertex_positions[:, 2]
    ambient = (0.08 + 0.92 * np.clip((z - 0.085) / 0.032, 0, 1) ** 1.65)[:, None]
    for tile, label, selection in anatomy(h):
        tri = h.triangles[selection]
        uv = local_uv(h, tile)[selection[h.triangle_udim_tiles == tile]].reshape(-1, 2)
        rows, index = np.unique(
            np.column_stack((tri.ravel(), uv)), axis=0, return_inverse=True
        )
        ids = rows[:, 0].astype(int)
        # glTF vertex attributes with four-byte strides. Keep original IDs at UV splits.
        attr = dict(
            POSITION=b.array(v[ids], bounds=True),
            NORMAL=b.array(normals[ids]),
            TEXCOORD_0=b.array(rows[:, 1:]),
            JOINTS_0=b.array(
                np.where(h.skinning_weights[:, ids].T > 0, np.arange(4), 0), "u1"
            ),
            WEIGHTS_0=b.array(h.skinning_weights[:, ids].T),
            _GNM_ID=b.array(ids),
        )
        pbr = dict(metallicFactor=0, roughnessFactor=0.66 if tile == 1001 else 0.38)
        mat = dict(name=label, pbrMetallicRoughness=pbr, extras=dict(udim=tile))
        if tile == 1001:
            pbr["baseColorTexture"] = dict(index=0)
        elif tile in (1002, 1004):
            if label.startswith("Iris"):
                Image.fromarray(eye_tile(h, tile, np.load(d / "iris.npy"))).save(
                    d / f"eye.{tile}.png"
                )
            pbr.update(
                baseColorTexture=dict(index=1 if tile == 1002 else 2),
                roughnessFactor=0.54 if label.startswith("Iris") else 0.45,
            )
        elif tile in (1003, 1005):
            mat.update(alphaMode="BLEND")
            pbr.update(baseColorFactor=[1, 1, 1, 0.025], roughnessFactor=0.12)
        else:
            color, rough = {
                "Enamel": ([0.62, 0.55, 0.44], 0.46),
                "Gums": ([0.30, 0.068, 0.068], 0.65),
                "Tongue": ([0.235, 0.043, 0.045], 0.72),
            }[label]
            pbr.update(roughnessFactor=rough, baseColorFactor=[*color, 1])
            # Keep tooth roots and recessed tongue in shade, including in other viewers.
            attr["COLOR_0"] = b.array(np.repeat(ambient[ids], 3, axis=1))
        targets = [
            dict(POSITION=b.array(delta[ids], bounds=True), NORMAL=b.array(nd[ids]))
            for delta, nd in zip(deltas, dn)
        ]
        mesh["primitives"].append(
            dict(
                attributes=attr,
                indices=b.array(index.ravel(), "<u2"),
                material=len(mats),
                targets=targets,
            )
        )
        mats.append(mat)
    images = [
        dict(bufferView=b.view((d / name).read_bytes()), mimeType="image/png")
        for name in ("skin.png", "eye.1002.png", "eye.1004.png")
    ]
    b.save(
        d / "avatar.glb",
        nodes=nodes,
        scene=0,
        scenes=[dict(nodes=[0, 1])],
        meshes=[mesh],
        skins=[rig],
        materials=mats,
        images=images,
        textures=[dict(source=i) for i in range(len(images))],
    )
