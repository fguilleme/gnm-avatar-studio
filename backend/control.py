"""Validated v1 broadcast protocol. No synthesis or guessed speech motion."""

import asyncio
import json
from typing import Annotated, Literal
from pathlib import Path
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    TypeAdapter,
    ValidationError,
    field_validator,
)
from fastapi import WebSocket, WebSocketDisconnect

channels = set(json.loads(Path(__file__).with_name("channels.json").read_text()))
Unit = Annotated[float, Field(ge=0, le=1)]
Axis = Annotated[float, Field(ge=-1, le=1)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Timed(Strict):
    transition_ms: int = Field(default=400, ge=0, le=10000)
    duration_ms: int = Field(default=0, ge=0, le=60000)


class Expression(Timed):
    type: Literal["expression"]
    emotion: Literal[
        "neutral",
        "happy",
        "sad",
        "angry",
        "surprised",
        "fearful",
        "disgusted",
        "curious",
        "thinking",
        "attentive",
        "amused",
    ]
    intensity: Unit = 1


class Weights(Timed):
    type: Literal["weights"]
    weights: dict[str, Unit]

    @field_validator("weights")
    @classmethod
    def known(cls, v):
        if set(v) - channels:
            raise ValueError("Unknown OpenXR channel")
        return v


class Head(Timed):
    type: Literal["head"]
    yaw: float = Field(default=0, ge=-55, le=55)
    pitch: float = Field(default=0, ge=-30, le=30)
    roll: float = Field(default=0, ge=-25, le=25)


class Gaze(Timed):
    type: Literal["gaze"]
    x: Axis = 0
    y: Axis = 0
    eye: Literal["both", "left", "right"] = "both"


class State(Timed):
    type: Literal["state"]
    state: Literal["idle", "listening", "thinking", "speaking", "reacting"]


Step = Annotated[
    Expression | Weights | Head | Gaze | State, Field(discriminator="type")
]


class Sequence(Strict):
    type: Literal["sequence"]
    steps: list[Step] = Field(min_length=1, max_length=64)


class Viseme(Strict):
    start_ms: int = Field(ge=0, le=3600000)
    end_ms: int = Field(gt=0, le=3600000)
    viseme: Literal["MBP", "AA", "EE", "OO", "FV", "L", "REST"]


class Track(Strict):
    type: Literal["visemes"]
    clip: str = Field(min_length=1, max_length=128)
    events: list[Viseme] = Field(max_length=400)

    @field_validator("events")
    @classmethod
    def ordered(cls, v):
        last = 0
        for e in v:
            if e.start_ms < last or e.end_ms <= e.start_ms:
                raise ValueError("Non-monotonic track")
            last = e.end_ms
        return v


command = TypeAdapter(Step | Sequence | Track)
peers = set()


async def control(ws: WebSocket):
    await ws.accept()
    peers.add(ws)
    try:
        while True:
            raw = await ws.receive_text()
            try:
                if len(raw) > 32768:
                    raise ValueError()
                msg = command.validate_json(raw).model_dump()
            except (ValidationError, ValueError):
                await ws.send_json(
                    {
                        "type": "error",
                        "detail": "Invalid v1 command, value or OpenXR channel",
                    }
                )
                continue
            sent = 0
            for other in tuple(peers - {ws}):
                try:
                    await asyncio.wait_for(other.send_json(msg), 1)
                    sent += 1
                except (TimeoutError, RuntimeError, WebSocketDisconnect, OSError):
                    peers.discard(other)
            await ws.send_json({"type": "ack", "peers": sent})
    except (WebSocketDisconnect, RuntimeError, KeyError):
        pass
    finally:
        peers.discard(ws)
