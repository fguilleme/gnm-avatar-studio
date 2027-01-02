import asyncio
import hashlib
from tempfile import TemporaryDirectory
from . import editor
from contextlib import asynccontextmanager
import json
import os
import re
import secrets
import sys
import uuid
from typing import Literal
import io
import shutil
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from urllib.parse import urlsplit
from pydantic import BaseModel
from fastapi import FastAPI, HTTPException, UploadFile, WebSocket, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from .control import control
from .avatar_look import AvatarLook, checked, load_look, save_look
from .player_profile import BustChange, PlayerProfile, load_profile, save_profile
from .speech_api import router as speech_routes
from .capture import router as capture_routes
from .editor import register
from .fit import ROOT, normalize
from .worker import write
from . import personal_memory


@asynccontextmanager
async def lifespan(app):
    from .classifier import get_classifier

    model = get_classifier()
    if getattr(model, "ready", None) is not None:
        await asyncio.wrap_future(model.ready)
    from . import portable, smart_turn

    smart_turn.model = await asyncio.to_thread(smart_turn.load)

    if not portable.vulkan_preview_enabled():
        yield
        return

    from .whisper_vulkan import decoder

    # Warm the same serial worker used for live PCM, without publishing any text.
    loop = asyncio.get_running_loop()
    try:
        if os.getenv("GNM_DEFER_VULKAN_WARMUP") != "1":
            await loop.run_in_executor(portable.worker, decoder.decode, bytes(32000))
        yield
    finally:
        await loop.run_in_executor(portable.worker, decoder.close)


app = FastAPI(title="GNM Avatar Studio", version="1.0", lifespan=lifespan)
store = ROOT / "avatars"
dist = ROOT / "frontend/dist"
token = os.getenv("GNM_TOKEN", "")
active = set()


def same_site(r):
    origin = r.headers.get("origin")
    host = r.headers.get("host", "").lower()
    if origin and urlsplit(origin).netloc.lower() != host:
        return False
    if token or r.url.hostname in ("localhost", "127.0.0.1", "::1"):
        return True
    # Tailscale Serve terminates TLS and forwards to our loopback listener.
    # Match the entire configured authority, never a suffix or a forwarded header.
    authority = os.getenv("GNM_SERVE_HOST", "").lower()
    return bool(
        authority
        and host == authority
        and (not origin or origin.lower() == f"https://{authority}")
    )


def valid(r):
    return not token or secrets.compare_digest(
        (
            r.headers.get("authorization", "").removeprefix("Bearer ")
            or r.cookies.get("studio", "")
        ).encode(),
        token.encode(),
    )


@app.middleware("http")
async def access(r: Request, call_next):
    if not same_site(r):
        return JSONResponse({"detail": "Origin rejected"}, 403)
    if r.url.path.startswith("/api/") and not valid(r):
        return JSONResponse({"detail": "Sign in required"}, 401)
    capture = r.url.path in ("/api/v1/capture/inspect", "/api/v1/capture/extract")
    if (
        r.method == "POST"
        and (capture or r.url.path.endswith(("/jobs", "/speech")))
        and not r.headers.get("content-length", "").isdigit()
    ):
        return JSONResponse({"detail": "Content-Length required"}, 411)
    if capture:
        if int(r.headers.get("content-length", 0)) > 257_000_000:
            return JSONResponse({"detail": "Max 256 MB video"}, 413)
    elif int(r.headers.get("content-length", 0)) > (
        49000000 if r.url.path.endswith("/jobs") else 13000000
    ):
        return JSONResponse({"detail": "Max 12 MB"}, 413)
    result = await call_next(r)
    if r.url.path == "/player":
        parent = os.getenv("GNM_COMPANION_PARENT", "")
        if not re.fullmatch(r"https://[a-z0-9.-]+(:[0-9]+)?", parent):
            parent = ""
        result.headers["Content-Security-Policy"] = (
            "frame-ancestors 'self' http://127.0.0.1:8787 " + parent
        ).rstrip()
    if r.url.path.startswith("/api/"):
        result.headers["Cache-Control"] = "private,no-store"
    result.headers["X-Content-Type-Options"] = "nosniff"
    return result


@app.post("/api/v1/session")
def session(r: Request):
    res = JSONResponse({"ok": True})
    if token:
        res.set_cookie(
            "studio",
            token,
            httponly=True,
            samesite="strict",
            secure=r.url.scheme == "https" or os.getenv("GNM_SECURE_COOKIE") == "1",
        )
    return res


@app.post("/api/v1/memory")
def memories(r: Request, change: personal_memory.Change):
    return personal_memory.manage(change, r.headers.get("x-gnm-device", ""))


@app.get("/api/v1/conversation/models")
async def conversation_models(r: Request):
    if os.getenv("GNM_ENABLE_ANI") != "1" and r.url.hostname != "127.0.0.1":
        raise HTTPException(403)
    from .polystrata import catalog

    return await catalog()


@app.websocket("/api/v1/conversation")
async def talk(ws: WebSocket):
    from .dialogue import conversation

    if not same_site(ws) or not valid(ws):
        return await ws.close(code=1008)
    await conversation(ws)


@app.websocket("/api/v1/control")
async def socket(ws: WebSocket):
    if not same_site(ws) or not valid(ws):
        return await ws.close(code=1008)
    await control(ws)


@app.get("/api/v1/channels")
def channel_names():
    return json.loads((ROOT / "backend/channels.json").read_text())


def appearance(d):
    cached = d / "appearance-v2"
    return cached if (cached / "info.json").is_file() else d


library_lock = Lock()


def finished(d):
    info = d / "info.json"
    return not d.is_symlink() and info.is_file() and not info.is_symlink()


def entries(folder):
    for d in sorted(folder.glob("*")):
        if re.fullmatch("[a-f0-9]{32}", d.name) and finished(d):
            info = json.loads((d / "info.json").read_text())
            cached = appearance(d)
            if cached != d:
                # Rebakes cache render statistics, not subsequent library edits.
                rendered = json.loads((cached / "info.json").read_text())
                if "name" in info:
                    rendered["name"] = info["name"]
                info = rendered
            if look := load_look(d):
                info["look"] = look.model_dump()
                if look.morphology is not None:
                    info["morphology"] = look.morphology
            # Expose only the rendering preference, never the rest of the profile.
            try:
                info["bust"] = load_profile(d).bust
            except HTTPException:
                info["bust"] = None  # Preserve access to avatars with unreadable settings.
            yield info


@app.get("/api/v1/avatars")
def library():
    with library_lock:
        return list(entries(store))


def directory(key):
    if not re.fullmatch("[a-f0-9]{32}", key):
        raise HTTPException(404)
    return store / key


class AvatarName(BaseModel):
    name: str
    previous_name: str | None = None


@app.put("/api/v1/avatars/{key}/name")
def rename_avatar(key: str, change: AvatarName):
    name = change.name.strip()
    if not name or len(name) > 50 or not name.isprintable():
        raise HTTPException(422, "Enter a name of 1 to 50 printable characters.")
    with library_lock:
        d = directory(key)
        if not finished(d):
            raise HTTPException(404, "Avatar not found")
        status_file = d / "status.json"
        if (
            status_file.exists()
            and json.loads(status_file.read_text())["progress"] != 100
        ):
            raise HTTPException(409, "Reconstruction in progress")
        path = d / "info.json"
        info = json.loads(path.read_text())
        current = info.get("name")
        if current != name:
            if change.previous_name is not None and change.previous_name != current:
                raise HTTPException(
                    409, "Name changed elsewhere. Reload before saving."
                )
            info["name"] = name
            with NamedTemporaryFile(dir=d, delete=False) as tmp:
                temp = Path(tmp.name)
                try:
                    tmp.write(json.dumps(info).encode())
                    tmp.flush()
                    temp.replace(path)
                finally:
                    temp.unlink(missing_ok=True)
        return {"id": key, "name": name}


def rig_path(d, look):
    base = appearance(d)
    if (
        look is None
        or look.morphology is None
        or look.morphology
        == json.loads((base / "info.json").read_text()).get("morphology", {})
    ):
        return base / "avatar.glb"
    digest = hashlib.sha256(
        json.dumps(look.morphology, sort_keys=True).encode()
    ).hexdigest()
    return d / f".shape-{digest}.glb"


@app.put("/api/v1/avatars/{key}/look")
async def update_look(key: str, look: AvatarLook):
    with library_lock:
        d = directory(key)
        if not finished(d):
            raise HTTPException(404, "Avatar not found")
        old = checked(d, look)
        if look.morphology is None:
            return save_look(d, look)
        previous, target = rig_path(d, old), rig_path(d, look)
        if target == previous and (target.is_file() or target.name == "avatar.glb"):
            return save_look(d, look)
        identity = d.stat().st_ino
    # Build off-lock, then revalidate. Only the atomic look rename selects
    # the new immutable rig. The original fit and GLB remain untouched.
    with TemporaryDirectory(
        dir=store, prefix=".editing-", ignore_cleanup_errors=True
    ) as tmp:
        build = target.name != "avatar.glb"
        if build:
            await editor.compute("save", d, look.morphology, Path(tmp), "Preview")
        with library_lock:
            if not finished(d) or identity != d.stat().st_ino:
                raise HTTPException(409, "Avatar changed during save.")
            checked(d, look)
            if build:
                (Path(tmp) / "avatar.glb").replace(target)
            try:
                saved = save_look(d, look)
            except Exception:
                if build and target != previous:
                    target.unlink(missing_ok=True)
                raise
            if previous != target and previous.name.startswith(".shape-"):
                try:
                    previous.unlink(missing_ok=True)
                except OSError:
                    pass  # cleanup cannot invalidate a committed revision
            return saved


@app.get("/api/v1/avatars/{key}/profile")
def get_profile(key: str):
    with library_lock:
        d = directory(key)
        if not finished(d):
            raise HTTPException(404, "Avatar not found")
        return load_profile(d)


@app.patch("/api/v1/avatars/{key}/profile")
def update_bust(key: str, change: BustChange):
    with library_lock:
        d = directory(key)
        if not finished(d):
            raise HTTPException(404, "Avatar not found")
        profile = load_profile(d)
        if profile.bust != change.previous:
            raise HTTPException(409, "Bust changed elsewhere. Reload Studio.")
        profile.bust = change.bust
        saved = save_profile(d, profile)
        return {"bust": saved.bust, "revision": saved.revision}


@app.put("/api/v1/avatars/{key}/profile")
def update_profile(key: str, profile: PlayerProfile):
    with library_lock:
        d = directory(key)
        if not finished(d):
            raise HTTPException(404, "Avatar not found")
        return save_profile(d, profile)


def trash_folder():
    folder = store / ".trash"
    if folder.is_symlink():
        raise HTTPException(409, "Trash is unavailable")
    return folder


@app.get("/api/v1/trash")
def trash():
    with library_lock:
        return [{"id": a["id"], "name": a["name"]} for a in entries(trash_folder())]


def move_avatar(src, dest):
    if not finished(src):
        raise HTTPException(404, "Avatar not found")
    if dest.exists() or dest.is_symlink():
        raise HTTPException(409, "ID already in use")
    status_file = src / "status.json"
    if status_file.exists() and json.loads(status_file.read_text())["progress"] != 100:
        raise HTTPException(409, "Reconstruction in progress")
    dest.parent.mkdir(mode=0o700, exist_ok=True)
    src.rename(dest)
    return {"id": dest.name}


@app.delete("/api/v1/avatars/{key}")
def remove_avatar(key: str):
    with library_lock:
        return move_avatar(directory(key), trash_folder() / key)


@app.post("/api/v1/trash/{key}/restore")
def restore_avatar(key: str):
    with library_lock:
        dest = directory(key)
        return move_avatar(trash_folder() / key, dest)


@app.delete("/api/v1/trash/{key}")
def purge_avatar(key: str):
    with library_lock:
        d = trash_folder() / directory(key).name
        if not finished(d):
            raise HTTPException(404, "Avatar not found")
        personal_memory.purge_avatar(key)
        shutil.rmtree(d)
        return {"id": key}


@app.get("/api/v1/avatars/{key}/{asset}")
def asset(key: str, asset: str, revision: int | None = None):
    d = directory(key)
    if asset == "avatar.glb" and finished(d):
        with library_lock:
            look = load_look(d)
            if revision is not None and revision != (look.revision if look else 0):
                raise HTTPException(409, "Avatar changed. Reload before opening.")
            path = rig_path(d, look)
            if not path.is_file() or path.is_symlink():
                raise HTTPException(404)
            return FileResponse(path)
    if asset != "portrait.png":
        d = appearance(d)
    if (
        asset
        not in {
            "avatar.glb",
            "portrait.png",
            "skin.png",
            "coverage.png",
            "hair.png",
            "segmentation.png",
            "confidence.png",
            "seams.png",
            "eye.1002.png",
            "eye.1004.png",
        }
        or not (d / "info.json").exists()
        or not (d / asset).is_file()
    ):
        raise HTTPException(404)
    return FileResponse(d / asset)


async def launch(d, name, mode):
    try:
        with (d / "worker.log").open("wb") as log:
            proc = await asyncio.create_subprocess_exec(
                sys.executable,
                "-m",
                "backend.worker",
                d.name,
                name,
                "--mode",
                mode,
                cwd=ROOT,
                stdout=log,
                stderr=log,
            )
            await proc.wait()
    finally:
        if json.loads((d / "status.json").read_text())["progress"] not in (-1, 100):
            write(
                d / "status.json",
                dict(progress=-1, stage="Worker stopped; check worker.log"),
            )


@app.post("/api/v1/jobs", status_code=202)
async def create(
    photo: UploadFile,
    refine: bool = True,
    mode: Literal["fast", "refined", "high"] | None = None,
    views: list[UploadFile] | None = None,
):
    views = views or []
    mode = mode or ("refined" if refine else "fast")
    if len(views) > 3 or (views and mode == "fast"):
        raise HTTPException(422, "Choose up to four views in Refined or High Fidelity")
    extras = [await f.read(12000001) for f in views]
    data = await photo.read(12000001)
    if active:
        raise HTTPException(409, "One reconstruction is already running")
    if max(map(len, [data, *extras])) > 12000000:
        raise HTTPException(413, "Max 12 MB")
    d = store / uuid.uuid4().hex
    d.mkdir(mode=0o700, parents=True)
    try:
        normalize(io.BytesIO(data), d / "portrait.png")
        if extras:
            from PIL import Image, ImageOps

            dirs = [d]
            for i, raw in enumerate(extras, 1):
                dest = d / f"view-{i}"
                dest.mkdir()
                normalize(io.BytesIO(raw), dest / "portrait.png")
                dirs.append(dest)
            sizes = [Image.open(path / "portrait.png").size for path in dirs]
            size = tuple(map(max, zip(*sizes)))
            for path in dirs:
                im = Image.open(path / "portrait.png")
                ImageOps.pad(
                    im, size, color=(114, 114, 114), method=Image.Resampling.LANCZOS
                ).save(path / "portrait.png")
    except ValueError as e:
        shutil.rmtree(d)
        raise HTTPException(422, str(e)) from e
    write(d / "status.json", dict(progress=1, stage="Starting CPU worker"))
    name = (photo.filename or "Portrait").rsplit(".", 1)[0][:50].strip() or "Portrait"
    task = asyncio.create_task(
        launch(d, "Portrait " + name if name.startswith("-") else name, mode)
    )
    active.add(task)
    task.add_done_callback(active.discard)
    return dict(id=d.name)


@app.get("/api/v1/jobs/{key}")
def status(key: str):
    p = directory(key) / "status.json"
    if not p.exists():
        raise HTTPException(404)
    return json.loads(p.read_text())


@app.get("/")
@app.get("/player")
def index():
    return FileResponse(dist / "index.html")


app.include_router(speech_routes)
app.include_router(capture_routes)
register(app, directory)

app.mount("/", StaticFiles(directory=dist, check_dir=False))
