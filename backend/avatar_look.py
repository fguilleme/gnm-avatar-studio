"""Validated appearance snapshots, independent of the fit and the original GLB."""

import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from typing import Annotated, Literal
from fastapi import HTTPException
from pydantic import Field, field_validator, model_serializer
from .control import Strict


# Mirror the safe ranges in HairStudio. Stored settings also reach other clients.
BOUNDS = {
    "bangs": (15, 155),
    "fringe": (0, 100),
    "fringeDirection": (-65, 65),
    "length": (40, 145),
    "layers": (0, 100),
    "shrinkage": (0, 100),
    "crownTexture": (0, 100),
    "front": (55, 140),
    "sides": (45, 150),
    "back": (40, 150),
    "crown": (65, 155),
    "volume": (35, 170),
    "topVolume": (40, 180),
    "sideVolume": (40, 180),
    "rearVolume": (40, 180),
    "lift": (0, 24),
    "spread": (-10, 32),
    "density": (65, 120),
    "clump": (55, 155),
    "wave": (-10, 22),
    "wavelength": (35, 190),
    "radius": (-8, 16),
    "frequency": (1, 9),
    "irregular": (0, 85),
    "variation": (0, 85),
    "straight": (0, 80),
    "tips": (0, 165),
    "line": (-18, 18),
    "lineWidth": (-45, 45),
    "temple": (-25, 45),
    "part": (-80, 80),
    "direction": (-40, 80),
    "sweep": (-65, 65),
    "ear": (0, 100),
    "asym": (-60, 60),
    "flow": (-32, 32),
    "highlights": (0, 100),
    "contrast": (0, 55),
    "grey": (0, 100),
    "rough": (28, 100),
    "spec": (0, 90),
    "aniso": (0, 95),
    "opacity": (52, 100),
    "scale": (94, 109),
    "turn": (-22, 22),
    "x": (-12, 12),
    "y": (-12, 12),
    "z": (-12, 12),
    "sway": (0, 100),
}
STYLES = {
    "bob",
    "bald",
    "auto",
    "lob",
    "shortWavy",
    "pixie",
    "wavy",
    "bun",
    "shortCurly",
    "pony",
    "tied",
    "medium",
    "buzz",
    "long",
    "softBob",
    "longCurly",
    "mediumCurly",
    "longWavy",
    "crop",
}


Shade = Literal["rose", "peach", "berry"]
Zone = Literal["lips", "cheeks", "eyes", "liner"]


class Makeup(Strict):
    shade: Shade
    wing: bool = Field(default=False)
    mascara: float = Field(default=0, ge=0, le=100)
    liner: float = Field(default=0, ge=0, le=100)
    tones: dict[Zone, Shade] = Field(default_factory=dict)
    lips: float = Field(ge=0, le=100)
    cheeks: float = Field(ge=0, le=100)
    eyes: float = Field(ge=0, le=100)

    @model_serializer(mode="wrap")
    def explicit_channels(self, handler):
        return {
            key: value
            for key, value in handler(self).items()
            if key in self.model_fields_set
        }


class Lighting(Strict):
    rig: Literal["studio", "daylight", "warm", "cinematic", "diagnostic"]
    tone: Literal["linear", "neutral", "film"]
    exposure: float = Field(ge=45, le=190)
    reflection: float = Field(ge=0, le=100)


Unit = Annotated[float, Field(ge=0, le=1)]


class Material(Strict):
    mode: Literal["a", "b", "c"]
    profile: Literal["auto", "desktop", "mobile"]
    relief: Unit
    scatter: Unit
    transmission: Unit


class Mouth(Material):
    tint: Unit
    occlusion: Unit
    wet: Unit


class Skin(Material):
    roughness: Unit
    correction: Unit
    radius: float = Field(ge=0, le=4)


class Eyes(Strict):
    mode: Literal["legacy", "contact", "target", "auto"]
    material: Literal["legacy", "full", "lite"]
    iris: Literal["original", "espresso", "chestnut", "amber", "fern", "slate", "fjord"]
    point: list[Annotated[float, Field(ge=-10, le=10)]] = Field(
        min_length=3, max_length=3
    )
    offset: list[Annotated[float, Field(ge=-8, le=8)]] = Field(
        min_length=6, max_length=6
    )
    effects: list[bool] = Field(min_length=5, max_length=5)
    legacy: list[Annotated[float, Field(ge=-1, le=1)]] | None = Field(
        default=None, min_length=4, max_length=4, exclude_if=lambda x: x is None
    )
    micro: bool
    assist: bool
    pupil: float = Field(ge=0.65, le=1.35)


class AvatarLook(Strict):
    eyes: Eyes | None = Field(default=None, exclude_if=lambda x: x is None)
    mouth: Mouth | None = Field(default=None, exclude_if=lambda x: x is None)
    skin: Skin | None = Field(default=None, exclude_if=lambda x: x is None)
    morphology: dict[str, Annotated[float, Field(ge=-100, le=100)]] | None = Field(
        default=None, max_length=60, exclude_if=lambda x: x is None
    )

    revision: int = Field(ge=0)
    hair: dict[str, float | str | list[float]] = Field(min_length=1, max_length=64)
    makeup: Makeup
    light: Lighting

    @field_validator("hair")
    @classmethod
    def validate_hair(cls, hair):
        if not isinstance(hair.get("style"), str) or hair["style"] not in STYLES:
            raise ValueError("Invalid hairstyle")
        for key, value in hair.items():
            if key == "style":
                continue
            if key in ("root", "tip", "color"):
                valid = isinstance(value, str) and (
                    not value or re.fullmatch(r"#[0-9a-fA-F]{6}", value)
                )
            elif key == "fringeMode":
                valid = value in ("curtain", "full", "swept")
            elif key == "renderer":
                valid = value in ("classic", "studio", "d", "e")
            elif key == "strands":
                valid = (
                    isinstance(value, float)
                    and value.is_integer()
                    and 0 <= value <= 30000
                )
            elif key == "sculpt":
                valid = isinstance(value, list) and (
                    not value
                    or (
                        9 <= len(value) <= 24579
                        and len(value) % 6 == 3
                        and all(n.is_integer() for n in value)
                        and value[0] == 1
                        and value[1] in (0, 1)
                        and 0 <= value[2] < 2**32
                        and value[3::6] == sorted(set(value[3::6]))
                        and all(
                            0 <= i < 4096
                            and 240 <= keep <= 1000
                            and max(abs(x), abs(y), abs(z)) <= 820
                            and 0 <= pivot <= 1000
                            for i, keep, x, y, z, pivot in zip(
                                *(value[j::6] for j in range(3, 9))
                            )
                        )
                    )
                )
            elif key == "locksG":
                valid = (
                    isinstance(value, list)
                    and len(value) == 10
                    and all(0 <= n <= 100 for n in value)
                    and 1 <= value[2] <= 3
                    and value[8] <= 60
                )
            elif key in ("fringeTrim", "fringeComb"):
                low, high = (0, 0.5) if key == "fringeTrim" else (-0.55, 0.55)
                valid = (
                    isinstance(value, list)
                    and len(value) in (0, 33)
                    and all(low <= x <= high for x in value)
                )
            elif key in BOUNDS:
                low, high = BOUNDS[key]
                valid = isinstance(value, float) and low <= value <= high
            else:
                valid = False
            if not valid:
                raise ValueError("Invalid groom setting")
        return hair


# Accept only known controls over HTTP. Preserve opaque extensions from disk
# separately, never reflecting them to the renderer or merging stale reset values.
FIELDS = {
    "hair": set(BOUNDS)
    | {
        "style",
        "root",
        "tip",
        "color",
        "fringeMode",
        "renderer",
        "strands",
        "sculpt",
        "locksG",
        "fringeTrim",
        "fringeComb",
    },
    **{
        key: cls.model_fields.keys()
        for key, cls in [
            ("eyes", Eyes),
            ("mouth", Mouth),
            ("skin", Skin),
            ("makeup", Makeup),
            ("light", Lighting),
        ]
    },
}


def known(data):
    result = {k: v for k, v in data.items() if k in AvatarLook.model_fields}
    for key, fields in FIELDS.items():
        if isinstance(result.get(key), dict):
            result[key] = {k: v for k, v in result[key].items() if k in fields}
    return AvatarLook.model_validate(result)


def load_look(folder: Path) -> AvatarLook | None:
    path = folder / "look.json"
    if path.is_symlink() or not path.is_file():
        return None
    try:
        return known(json.loads(path.read_bytes()))
    except (OSError, ValueError, AttributeError):
        return None


def checked(folder, look):
    old = load_look(folder)
    if old is None and (folder / "look.json").exists():
        raise HTTPException(409, "Unreadable saved appearance. Check the avatar files.")
    if look.revision != (old.revision if old else 0):
        raise HTTPException(409, "Appearance changed elsewhere. Reload before saving.")
    return old


def save_look(folder: Path, look: AvatarLook) -> AvatarLook:
    old = checked(folder, look)
    path = folder / "look.json"
    data = json.loads(path.read_bytes()) if old else {}
    for key, value in look.model_dump().items():
        if key in FIELDS and isinstance(data.get(key), dict):
            value = {
                **{k: v for k, v in data[key].items() if k not in FIELDS[key]},
                **value,
            }
        data[key] = value
    data["revision"] += 1
    saved = known(data)
    payload = json.dumps(data, allow_nan=False).encode()
    tmp = NamedTemporaryFile(dir=folder, delete=False)
    temp = Path(tmp.name)
    try:
        with tmp:
            tmp.write(payload)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)
    return saved
