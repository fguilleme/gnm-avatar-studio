"""Optical transfer tests use the same local GNM topology as the detector."""

import json
import subprocess
from pathlib import Path

import numpy as np
import pytest
from scipy.spatial.transform import Rotation


_models = Path(__file__).resolve().parents[1] / "models"
requires_topology = pytest.mark.skipif(
    not all(
        (_models / path).is_file()
        for path in (
            "v4_0/gnm_head.npz",
            "v4_0/gnm_openxr_head.npz",
            "prediction/v4_0/landmarks/head/edge_xxs/metadata.json",
        )
    ),
    reason="requires cached GNM V4 Head, OpenXR Head and EDGE_XXS landmarks",
)


@requires_topology
def test_channel_transfer():
    from scripts.expression_capture import template, transfer

    t, stable = template()
    v = np.tile(t, (60, 1, 1))
    # Eyelid closure, later jaw opening, then an asymmetric brow raise.
    v[12:22, [170, 171, 183], 1] -= 8
    v[16:25, [233, 234, 603], 1] -= 14
    v[31:45, [10, 11, 12], 1] += 6
    obs = v[:, :, :2] * [3, -3] + [400, 1300]
    result = transfer(obs, np.zeros((60, 2)))
    assert result["format"] == "gnm-motion-1"
    data = dict(zip(result["channels"], np.array(result["frames"]).T))
    assert data["lidL"][18] < -0.8 and data["lidR"][18] > -0.1
    assert data["jaw"][14] < 0.03 and data["jaw"][20] > 0.31
    assert data["outerL"][38] > 0.5 and data["outerR"][38] < 0.15
    # Same contract in the Player: arbitrary direct morph keys are forbidden.
    subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            "import {readScore} from './frontend/src/expressionScore.ts';import fs from 'node:fs';if (!readScore(JSON.parse(fs.readFileSync(0,'utf8')))?.capture) process.exit(1);",
        ],
        input=json.dumps(result),
        text=True,
        check=True,
    )


@requires_topology
def test_pose_is_separate_from_expression():
    from scripts.expression_capture import template, transfer

    t, _ = template()
    angles = np.zeros((80, 3))
    angles[40:] = [16, -8, 13]
    r = Rotation.from_euler("YXZ", angles, degrees=True).as_matrix()
    obs = ((t - t.mean(axis=0)) @ r.transpose(0, 2, 1))[:, :, :2] * [3, -3] + [420, 500]
    motion = transfer(obs, np.zeros((80, 2)))
    w = dict(zip(motion["channels"], np.array(motion["frames"]).T))
    for key, ref in [("yaw", 16), ("pitch", 8), ("roll", 13)]:
        assert w[key][64] - w[key][16] == pytest.approx(ref, abs=1.5)
    for key in ["jaw", "lidL", "outerR", "smileR"]:
        assert w[key][64] == pytest.approx(w[key][16], abs=0.03)
    with pytest.raises(ValueError):
        transfer(obs * 0, np.zeros((80, 2)))


def test_gaze_tracks_visible_iris_and_rejects_flat_patch():
    from scripts.expression_capture import iris

    img = np.full((50, 96), 180, np.uint8)
    outline = np.array([[8, 25], [28, 10], [66, 10], [88, 25], [68, 40], [28, 40]])
    assert np.isnan(iris(img, outline)).all()
    yy, xx = np.indices(img.shape)
    img[(xx - 63) ** 2 + (yy - 24) ** 2 < 100] = 18
    assert iris(img, outline) == pytest.approx([63, 24], abs=2)


@requires_topology
def test_visible_teeth_redistribute_opening_not_extra_jaw():
    from scripts.expression_capture import enamel, template, transfer

    t, _ = template()
    p = t[:, :2] * [3, -3] + [120, 800]
    p[[233, 234, 603], 1] += 30
    image = np.full((220, 240, 3), [160, 80, 90], np.uint8)
    assert enamel(image, p) == 0
    image[90:109, 70:170] = [207, 194, 187]
    assert enamel(image, p) > 0.6
    points = np.tile(p, (40, 1, 1))
    take = transfer(points, np.zeros((40, 2)), np.repeat([0.0, 1.0], 20))
    data = dict(zip(take["channels"], np.array(take["frames"]).T))
    assert data["jaw"][30] < data["jaw"][10]
    assert data["upperLip"][30] > data["upperLip"][10] + 0.3
    assert data["smileL"][30] == data["smileL"][10]
