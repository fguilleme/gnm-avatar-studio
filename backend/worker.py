"""One CPU reconstruction per subprocess. Never import GNM in the server."""

import argparse
import time
import json
import resource
from .fit import ROOT, fit


def write(path, info):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(info))
    tmp.replace(path)


def generate(d, name, refine=True, reuse=False, mode=None):
    start = time.monotonic()

    def progress(percent, stage):
        write(d / "status.json", dict(progress=percent, stage=stage))

    try:
        for line in (ROOT / "scripts/models.sha256").read_text().splitlines():
            if not (ROOT / line.split()[1]).is_file():
                raise ValueError("Missing model cache. Run scripts/setup.sh first.")
        if not reuse:
            fit(d, refine, progress, mode)
        progress(72, "Baking skin and visibility")
        from .texture import bake
        from .glb import export
        import numpy as np

        info = bake(d)
        if list(d.glob("view-?")):
            from .texture import fuse

            info["coverage"] = fuse(d)
        if (d / "metrics.json").exists():
            info["fit_metrics"] = json.loads((d / "metrics.json").read_text())
        progress(87, "Exporting OpenXR rig")
        export(d)
        with np.load(d / "fit.npz") as data:
            seconds = float(data["seconds"])
        write(
            d / "info.json",
            dict(
                id=d.name,
                name=name,
                refined=refine,
                fit_seconds=seconds,
                build_seconds=time.monotonic() - start,
                reused_fit=reuse,
                peak_KiB=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                **info,
            ),
        )
        progress(100, "Ready")
    except Exception as e:
        write(
            d / "status.json",
            dict(
                progress=-1,
                stage=str(e)[:250]
                if isinstance(e, ValueError)
                else "Reconstruction failed. Check local worker log.",
            ),
        )
        raise


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("id")
    parser.add_argument("name")
    parser.add_argument("--fast", action="store_true")
    parser.add_argument("--mode", choices=["fast", "refined", "high"])
    args = parser.parse_args()
    generate(
        ROOT / "avatars" / args.id,
        args.name,
        not args.fast and args.mode != "fast",
        mode=args.mode,
    )
