"""Synthetic silhouettes, never private portraits."""

import numpy as np
import pytest
from backend.scalp import suggestion


def mask():
    s = np.zeros((320, 300, 6), dtype=np.float32)
    s[60:220, 80:220, 3] = 1
    s[10:60, 30:270, 1] = 1
    s[40:265, 30:80, 1] = 1
    s[40:265, 220:270, 1] = 1
    return s


def infer(s):
    s[:, :, 3] *= 1 - s[:, :, 1]
    return suggestion(np.zeros((*s.shape[:2], 3), dtype=np.uint8), s)


@pytest.mark.parametrize("flip", [False, True])
def test_swept_lob(flip):
    s = mask()
    for i in range(40):
        s[60 + i, 80 : 158 - i * 2, 1] = 1
    a = infer(s[:, ::-1].copy() if flip else s)
    assert a["style"] == "softBob"
    assert a["settings"]["fringeMode"] == "swept"
    assert (a["settings"]["fringeDirection"] > 0) == flip
    assert a["settings"]["fringe"] >= 60


def test_open_forehead_and_clipped_ends():
    s = mask()
    assert infer(s.copy())["settings"]["fringe"] == 0
    for i in range(40):
        s[60 + i, 80 : 158 - i * 2, 1] = 1
    assert infer(s.copy())["style"] == "softBob"
    assert infer(s[:240].copy())["style"] != "softBob"
    s[260:300, 30:80, 1] = 1
    assert infer(s)["style"] != "softBob"


def test_missing_hair_mask():
    s = mask()
    s[:, :, 1] = 0
    assert infer(s)["settings"] == {}
