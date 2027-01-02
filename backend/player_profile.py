"""Per-avatar Player settings, separate from the public rig and chat threads."""

from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import Field, ValidationError

from .control import Strict

Temperament = Literal["balanced", "gentle", "playful", "reserved"]
Engine = Literal["qwen", "fish", "elevenlabs", "mistral", "openai", "remote", "default"]
Voice = Annotated[str, Field(min_length=1, max_length=128, pattern=r"^[^\x00-\x1f]+$")]


class ReactionProfile(Strict):
    enabled: bool = True
    listen: float = Field(default=1, ge=0, le=2)
    speak: float = Field(default=1, ge=0, le=2)
    frequency: float = Field(default=1, ge=0, le=1.5)
    patience: Literal[1300, 2100] = 1300


Bust = Literal["default", "off", "classic", "natural", "portrait", "adaptive"]


class BustChange(Strict):
    previous: Bust
    bust: Bust


class PlayerProfile(Strict):
    bust: Bust = "default"
    revision: int = Field(ge=0)
    temperament: Temperament = "balanced"
    persona: str = Field(default="", max_length=1600)
    engine: Engine | Literal[""] = ""
    voices: dict[Engine, Voice] = Field(default_factory=dict)
    choice: str = Field(
        default="ani", max_length=154, pattern=r"^(ani|polystrata|ani:[^\x00-\x1f]+)$"
    )
    web: Literal["auto", "manual", "off"] = "auto"
    subtitles: bool = True
    fast: bool = True
    expressive: bool = False
    head: float = Field(default=1, ge=0, le=1.75)
    angle: int = Field(default=0, ge=-60, le=60)
    reactions: ReactionProfile = Field(default_factory=ReactionProfile)


def load_profile(folder: Path) -> PlayerProfile:
    path = folder / "profile.json"
    if path.is_symlink():
        raise HTTPException(409, "Invalid profile path")
    try:
        return PlayerProfile.model_validate_json(path.read_bytes())
    except FileNotFoundError:
        return PlayerProfile(revision=0)
    except (OSError, ValidationError):
        # Never replace an unreadable profile with browser defaults.
        raise HTTPException(409, "Cannot read avatar profile") from None


def save_profile(folder: Path, profile: PlayerProfile) -> PlayerProfile:
    # The caller holds library_lock through the version check and rename.
    current = load_profile(folder)
    if "bust" not in profile.model_fields_set:
        profile = profile.model_copy(update={"bust": current.bust})
    if profile.revision != current.revision:
        raise HTTPException(409, "Settings changed elsewhere.")
    saved = profile.model_copy(update={"revision": profile.revision + 1})
    with NamedTemporaryFile(dir=folder, delete=False) as tmp:
        path = Path(tmp.name)
        try:
            tmp.write(saved.model_dump_json().encode())
            tmp.flush()
            path.replace(folder / "profile.json")
        finally:
            path.unlink(missing_ok=True)
    return saved
