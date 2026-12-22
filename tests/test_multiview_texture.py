"""Exercise fusion of baked UVs without a model download or private portraits."""

import numpy as np
from PIL import Image
from backend import texture


def atlas(d, rgb, confidence):
    d.mkdir(exist_ok=True)
    Image.fromarray(rgb.astype("uint8")).save(d / "skin.png")
    Image.fromarray(confidence.astype("uint8")).save(d / "confidence.png")
    coverage = np.where((confidence > 97)[..., None], [90, 229, 182], [122, 60, 55])
    Image.fromarray(coverage.astype("uint8")).save(d / "coverage.png")


def test_fade_profile_shadow_into_unobserved_cheek(tmp_path, monkeypatch):
    # The hero has only a completed skin tone at the temple. The second
    # camera adds a shadow, a sharp silhouette cut and real fine detail.
    monkeypatch.setattr(texture, "bake", lambda path: None)
    y, x = np.indices((256, 256))
    hero = np.full((*x.shape, 3), 160)
    atlas(tmp_path, hero, np.where(x >= 145, 255, 0))
    side = hero.copy()
    side[x < 128] -= 40
    side[:, 94:96] += 18
    confidence = np.clip((x - 30) * 55, 0, 255)
    confidence[y >= 128] = np.where(x[y >= 128] >= 34, 255, 0)
    atlas(tmp_path / "view-1", side, confidence)
    coverage = texture.fuse(tmp_path)
    fused = np.asarray(Image.open(tmp_path / "skin.png")).astype(int)
    assert np.abs(np.diff(fused[:, :70], axis=1)).max() <= 9
    assert np.array_equal(fused[:, :30], hero[:, :30])
    assert np.array_equal(fused[:, 145:], hero[:, 145:])
    assert (fused[:, 94] - fused[:, 93]).min() >= 15
    assert coverage > 0.75


def test_fringe_tips_do_not_print_on_skin_or_erase_horizontal_brow():
    grey = np.full((80, 80), 150, np.uint8)
    grey[5:46, 34:37] = 45  # narrow lock down past the semantic mask
    grey[49:54, 17:66] = 45  # actual eyebrow
    grey[5:46, 70:73] = 45  # away from detected hair
    hair = np.zeros_like(grey, dtype=np.float32)
    hair[:38, 22:53] = 0.8
    reject = texture.fringe_tips(grey, hair, 21)
    assert reject[44, 35] > 0.95
    assert not reject[50, 35] and not reject[44, 71]
    assert not reject[44, 41]


def test_side_order_does_not_change_exposure(tmp_path, monkeypatch):
    monkeypatch.setattr(texture, "bake", lambda path: None)
    hero = np.full((64, 64, 3), 140)
    w = np.full(hero.shape[:2], 170)
    w[:, :20] = 0
    side = np.full_like(w, 255)
    results = []
    for first, second in [(20, -10), (-10, 20)]:
        atlas(tmp_path, hero, w)
        for i, shift in enumerate((first, second), 1):
            c = hero + shift
            # Different local illumination in three equal overlap bands.
            if shift > 0:
                c[:, 20:35] -= 18
                c[:, 50:] += 18
            else:
                c[:, 20:35] -= 12
                c[:, 35:50] += 12
            atlas(tmp_path / f"view-{i}", c, side)
        texture.fuse(tmp_path)
        results.append(np.asarray(Image.open(tmp_path / "skin.png")))
    assert np.array_equal(*results)
