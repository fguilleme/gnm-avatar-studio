"""Summarize independent reaction_benchmark runs; first trial per process is cold."""

import json
import sys
from pathlib import Path
import numpy as np

runs = [json.loads(Path(arg).read_text()) for arg in sys.argv[1:]]
for enabled in (False, True):
    for cold in (True, False):
        rows = [
            row
            for run in runs
            for i, row in enumerate(run)
            if row["enabled"] == enabled and (i == 0) == cold
        ]
        if not rows:
            continue
        print(
            "adaptive" if enabled else "classic", "cold" if cold else "warm", len(rows)
        )
        for k in [
            "capture",
            "attention",
            "first_movement",
            "useful",
            "wait_ms",
            "pair_ms",
            "reread_ms",
            "websocket_rtt_ms",
            "render_ms",
            "visible",
            "word",
            "first_audio",
            "final",
            "queue",
            "cpu",
            "rss",
            "frame_p95",
            "partials",
        ]:
            vals = []
            for row in rows:
                x = row["frame_ms"][2] if k == "frame_p95" else row.get(k)
                if x is not None:
                    vals.extend(x if isinstance(x, list) else [x])
            if vals:
                print(k, len(vals), np.round(np.percentile(vals, [50, 95]), 2).tolist())
        print(
            "drops",
            sum(r["drops"] + r["rejects"] for r in rows),
            "live success",
            sum(
                set(r["attitudes"]) == {"concerned", "happy", "relieved"} for r in rows
            ),
            "both accents",
            sum({"curious", "relieved"} <= set(r["speaker"]) for r in rows),
        )
