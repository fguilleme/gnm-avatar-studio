"""Adapted from Google LLC 2026 fit_gnm_to_image.py (Apache-2.0).
Local single-person fitting; persist camera and bind mesh instead of rendering.
"""

from functools import lru_cache
from pathlib import Path
import os
import time
import numpy as np
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault("GNM_CACHE_DIR", str(ROOT / "models"))
os.environ.setdefault("JAX_PLATFORMS", "cpu")


def normalize(src, dst):
    try:
        with Image.open(src, formats=["JPEG", "PNG", "WEBP"]) as im:
            if (
                im.width * im.height > 25000000
                or min(im.size) < 128
                or getattr(im, "is_animated", False)
            ):
                raise ValueError("One still portrait, min 128 px, max 25 MP.")
            rgb = ImageOps.exif_transpose(im).convert("RGB")
            rgb.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
            rgb.info.clear()
            rgb.save(dst, "PNG")
    except (OSError, Image.DecompressionBombError) as e:
        raise ValueError("Unreadable image. Use JPEG, PNG or WebP.") from e


@lru_cache(maxsize=1)
def shapes():
    from gnm.shape import gnm_numpy as n
    from gnm.prediction import gnm_loader

    v = n.GNMMajorVersion.V4
    h = gnm_loader.load_gnm_from_remote(n.GNM, version=v, variant=n.GNMVariant.HEAD)
    x = n.GNM.from_remote(version=v, variant=n.GNMVariant.OPENXR_HEAD)
    if not np.array_equal(h.triangles, x.triangles) or not np.array_equal(
        h.skinning_weights, x.skinning_weights
    ):
        raise ValueError("GNM Head / OpenXR topology mismatch")
    return h, x


@lru_cache(maxsize=1)
def regressors():
    from gnm.shape import gnm_numpy as n
    from gnm.prediction.predictors import gmr, landmarks
    from gnm.prediction.models import catalog

    kw = dict(version=n.GNMMajorVersion.V4, variant=n.GNMVariant.HEAD)
    return (
        landmarks.LandmarkModel.from_remote(
            **kw, preset=catalog.LandmarkModelPreset.EDGE_XXS
        ),
        gmr.GMRModel.from_remote(
            **kw,
            preset=catalog.GMRModelPreset.VIT_LARGE,
            signature="inference_with_camera_to_image",
        ),
    )


def fit(d, refine, progress, mode=None):
    mode = mode or ("refined" if refine else "fast")
    dirs = [d, *sorted(d.glob("view-?"))]
    if len(dirs) > 1 and mode == "fast":
        raise ValueError("Multiple views require Refined or High Fidelity")
    start = time.monotonic()
    progress(5, "Loading GNM V4")
    from gnm.prediction.fitter import (
        collection,
        parameters,
        sample_data_loader,
        first_order_fitter,
        forward,
    )
    from gnm.prediction.fitter.losses import face_losses
    from gnm.prediction.fitter.processors import (
        box,
        gmr,
        intrinsics,
        landmark_weights,
        landmarks,
        pnp_initializer,
    )
    from gnm.prediction.fitter.scenarios import collection_builder, presets
    from gnm.prediction.predictors.detectors import iterative_detector
    from gnm.shape import gnm_jax

    h, _ = shapes()
    glr, model = regressors()
    if len(dirs) > 1:
        import shutil
        from tempfile import TemporaryDirectory

        with TemporaryDirectory(dir=d) as frames:
            for i, path in enumerate(dirs):
                shutil.copyfile(path / "portrait.png", Path(frames) / f"{i}.png")
            sample = sample_data_loader.load_sample(frames)
    else:
        sample = sample_data_loader.load_sample(str((d / "portrait.png").resolve()))
    builder = collection_builder.CollectionBuilder.from_scenario(
        sample.scenario,
        gnm_np=h,
        image_processor=sample.image_processor,
    )
    obs, p = builder.processors[0].process(
        collection.Collection(), parameters.FittingParameters()
    )
    progress(15, "Detecting face")
    detector = iterative_detector.IterativeDetector(model=glr)
    obs, p = box.IndependentImageBoxProcessor(detector=detector).process(obs, p)
    if not np.any(obs.boxes.mask):
        raise ValueError("No face detected. Use a well-lit, nearly frontal portrait.")
    progress(23, "Dense landmarks")
    obs, p = landmarks.DenseLandmarksProcessor(model=glr, refinement_steps=0).process(
        obs, p
    )
    if not np.any(obs.landmarks.mask):
        raise ValueError("No usable facial landmarks")
    progress(32, "Regressing identity and camera pose")
    for stage in (
        *builder.processors[1:],
        landmark_weights.OutOfFrameWeightsProcessor(),
        intrinsics.IntrinsicsFromImageSizeProcessor(),
        gmr.GMRProcessor(model=model, gnm_np=h),
        pnp_initializer.GNMPnPInitializer(gnm_np=h),
    ):
        obs, p = stage.process(obs, p)

    def snapshot():
        E, K = p.camera.get_opencv_matrices()
        records = []
        for i, batch in enumerate(
            parameters.iter_parameter_batches(p.gnm, batch_size=1)
        ):
            params = {
                k: np.asarray(batch[k][0])
                for k in ("identity", "expression", "rotations", "translation")
            }
            if (
                not all(np.isfinite(v).all() for v in params.values())
                or np.linalg.norm(params["identity"]) < 1e-4
            ):
                raise ValueError("Invalid or empty identity")

            def frame(a):
                return np.asarray(a).reshape(len(dirs), -1)[i]

            records.append(
                dict(
                    **params,
                    neutral=h(identity=params["identity"]),
                    posed=h(**params),
                    E=np.broadcast_to(
                        np.asarray(E).reshape(-1, 4, 4), (len(dirs), 4, 4)
                    )[i],
                    K=np.asarray(K).reshape(-1, 3, 3)[i],
                    roi=frame(obs.boxes.xyxy),
                    landmarks=frame(obs.landmarks.points).reshape(-1, 2),
                    weights=frame(obs.landmarks.weights) * frame(obs.landmarks.mask),
                    seconds=time.monotonic() - start,
                )
            )
        if len(records) != len(dirs) or not all(
            np.allclose(a["identity"], records[0]["identity"])
            and np.count_nonzero(a["weights"]) > 40
            for a in records
        ):
            raise ValueError("Each view must contain a usable face of the same subject")
        return records

    initial = snapshot()
    if mode != "fast":
        progress(48, "Refining against landmarks · CPU")
        j = gnm_jax.GNM.from_gnm(h)
        fitter = first_order_fitter.FirstOrderFitter(
            stages=presets.presets_for_scenario(sample.scenario),
            forward_fn=lambda parameters, collection: forward.landmark_fitting_forward(
                gnm_jnp=j, parameters=parameters, collection=collection
            ),
            losses=face_losses.build_face_loss(gnm_np=h),
            verbose=False,
        )
        obs, p = fitter.process(obs, p)
    progress(65, "Neutralizing expression and pose")
    from .fidelity import improve, report
    import json

    refined = snapshot() if mode != "fast" else initial
    final = refined
    if mode == "high":
        progress(68, "Robust identity and camera · skin contours")
        final = improve(h, refined, dirs)
    for folder, g, r, f in zip(dirs, initial, refined, final):
        metrics = {"mode": mode, "views": len(dirs), "fast": report(g)}
        if mode != "fast":
            metrics["refined"] = report(r)
        if mode == "high":
            metrics["high"] = report(f)
        (folder / "metrics.json").write_text(json.dumps(metrics))
        np.savez(
            folder / "fit.npz",
            **f,
            initial_identity=g["identity"],
            initial_posed=g["posed"],
            initial_K=g["K"],
            refined_identity=r["identity"],
            refined_posed=r["posed"],
            refined_K=r["K"],
        )
