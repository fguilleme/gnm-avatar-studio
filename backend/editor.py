"""One independent process for native previews. Only publish completed copies."""

import asyncio
import multiprocessing
import uuid
import shutil
from concurrent.futures import ProcessPoolExecutor
from pydantic import BaseModel, Field, FiniteFloat
from fastapi import HTTPException
from typing import Literal
from .morph import handle


class Edit(BaseModel):
    settings: dict[str, FiniteFloat] = Field(max_length=60)
    name: str = Field(default="Edited", min_length=1, max_length=80)


pool = ProcessPoolExecutor(1, mp_context=multiprocessing.get_context("spawn"))
slots = asyncio.Semaphore(3)


async def compute(*args):
    if slots.locked():
        raise HTTPException(429, "Editor busy; retry")
    async with slots:
        try:
            return await asyncio.get_running_loop().run_in_executor(pool, handle, *args)
        except ValueError as e:
            raise HTTPException(422, str(e)) from e


def register(app, directory):
    @app.get("/api/v1/morphology")
    async def schema():
        return await compute("schema")

    @app.post("/api/v1/avatars/{key}/{action}")
    async def change(
        key: str, action: Literal["preview", "save", "compare", "hair"], body: Edit
    ):
        src = directory(key)
        if not (src / "info.json").is_file():
            raise HTTPException(404)
        if action != "save":
            return await compute(action, src, body.settings)
        dest = directory(uuid.uuid4().hex)
        dest.mkdir(mode=0o700)
        try:
            return await compute(action, src, body.settings, dest, body.name)
        except Exception:
            shutil.rmtree(dest, ignore_errors=True)
            raise
