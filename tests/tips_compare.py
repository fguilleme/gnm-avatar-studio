import numpy as np, sys, json
from PIL import Image, ImageDraw
from pathlib import Path

old, new = map(Path, sys.argv[1:])
assert old != new
a = json.loads((old / "tips.json").read_text())
b = json.loads((new / "tips.json").read_text())
n = min(len(a), len(b))
print("samples", n)
assert n == len(a) == len(b) == 16 and a == b


def pix(path):
    return np.array(Image.open(path).convert("RGB")).astype(float)


result = Image.new("RGB", (1260, 8 * 192), "#151923")
draw = ImageDraw.Draw(result)
stats = []
for i, r in enumerate(a[:n]):
    t = r["tag"]
    key = t.split("_")[0]
    y = r["y"]
    rise = r["rise"]
    O, N = [pix(p / (t + ".png")) for p in (old, new)]
    B = pix(old / (key + ".png"))
    assert np.max(abs(B - pix(new / (key + ".png")))) < 2
    x = np.arange(258, 415)
    target = y + (x + 0.5 - 254) * rise / 165

    # Sample colour across blade; fitted 50% contrast between local hair and background.
    def sample(im):
        q = target[None, :] + np.arange(-10, 11)[:, None] - 0.5
        k = np.floor(q).astype(int)
        return im[k, x] + (im[k + 1, x] - im[k, x]) * (q - k)[:, :, None]

    ref, cur = sample(O), sample(N)
    hair = ref[4:7].mean(0)
    bg = ref[14:17].mean(0)
    v = hair - bg
    den = (v * v).sum(1)
    valid = (den > 30**2) & (abs(ref[13:17] - bg).mean((0, 2)) < 12)

    def edge(arr):
        val = ((arr - bg) * v).sum(2) / np.maximum(den, 1)
        vals = val - 0.5
        idx = np.argmin(
            np.where(
                (vals[:-1] >= 0) & (vals[1:] < 0),
                abs(np.arange(-10, 10)[:, None] + 0.5),
                100,
            ),
            axis=0,
        )
        j = np.arange(len(idx))
        return (
            idx
            - 10
            + vals[idx, j] / np.maximum(vals[idx, j] - vals[idx + 1, j], 0.0001)
        )

    a0, a1 = edge(ref), edge(cur)
    valid &= abs(a0) < 2.5
    below = np.max(abs(cur[12:] - ref[12:]), axis=2)
    grad = lambda m: np.linalg.norm(np.diff(m[7:14], axis=0), axis=2).max(0)
    stats.append(
        dict(
            tag=t,
            base=a0[valid].tolist(),
            test=a1[valid].tolist(),
            before=grad(ref)[valid].tolist(),
            after=grad(cur)[valid].tolist(),
            changedBelow=int((below > 8).sum()),
            deep=int((np.max(abs(cur[16:] - ref[16:]), axis=2) > 8).sum()),
            upper=int((abs(cur[:2] - ref[:2]) > 8).sum()),
            tails=int(((a0 <= 2) & (a1 > 2) & valid).sum()),
            forward=int(((a1 - a0)[valid] > 0.75).sum()),
            holes=int(
                (
                    (np.linalg.norm(cur[6] - bg, axis=1) < 0.25 * np.sqrt(den))
                    & (np.linalg.norm(ref[6] - bg, axis=1) > 0.75 * np.sqrt(den))
                    & valid
                ).sum()
            ),
        )
    )
    if i % 2 == 0:
        for j, (im, label) in enumerate(
            [
                (O, "Référence"),
                (N, "Effilage"),
                (np.minimum(255, abs(O - N) * 4), "Différence ×4"),
            ]
        ):
            off = (420 * j, 192 * (i // 2))
            yy = int(y + rise / 2) - 42
            crop = (
                Image.fromarray(im.astype("uint8"))
                .crop((232, yy, 442, yy + 82))
                .resize((420, 164))
            )
            result.paste(crop, (off[0], off[1] + 24))
            draw.text((off[0] + 5, off[1] + 3), f"{key}  {rise} px   {label}")
result.save(new / "comparison.png")
(new / "edge.json").write_text(json.dumps(stats))
print(
    "new forward >.75 px, new holes 4px upstream",
    sum(r["forward"] for r in stats),
    sum(r["holes"] for r in stats),
)
for group in [
    stats,
    [r for r in stats if "_0_" in r["tag"]],
    [r for r in stats if "_-36_" in r["tag"]],
]:
    if not group:
        continue

    def col(k):
        return np.array(sum([r[k] for r in group], []))

    base, test = col("base"), col("test")
    print(
        "N",
        len(base),
        "base/after median",
        np.median(base),
        np.median(test),
        "retrait p50 p95 max",
        np.percentile(base - test, [50, 95, 100]),
        "absolute error",
        np.percentile(abs(test), [50, 95, 100]),
        "sharpness reduction %",
        100 * (1 - col("after").mean() / col("before").mean()),
        "below >8",
        sum(r["changedBelow"] for r in group),
        "deep",
        sum(r["deep"] for r in group),
        "upper",
        sum(r["upper"] for r in group),
    )

    assert (
        len(base) > 400
        and np.median(abs(test)) < 1
        and np.percentile(abs(test), 95) < 2
    )
    assert (
        np.median(base - test) < 0.8
        and col("after").mean() < 0.95 * col("before").mean()
    )
assert not any(r["deep"] or r["tails"] or r["holes"] for r in stats)
