"""First-run synthetic Google sample, never overwrite a user portrait."""

from backend.worker import generate, ROOT
from backend.fit import normalize
from tempfile import TemporaryDirectory
from uuid import uuid4
from pathlib import Path

with TemporaryDirectory(dir=ROOT / "evidence") as scratch:
    work = Path(scratch) / uuid4().hex
    work.mkdir()
    normalize(
        ROOT / "vendor/GNM/gnm/prediction/fitter/sample_data/single_image/image_01.jpg",
        work / "portrait.png",
    )
    generate(work, "Studio Demo", refine=False)
    work.rename(ROOT / "avatars" / work.name)
