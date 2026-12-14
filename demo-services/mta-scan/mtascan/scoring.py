"""Read and atomically save the current version of the live River scorer."""

from __future__ import annotations

import json
import os
import pickle
import tempfile
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from .online_score import (
    ModelBundle,
    ModelTelemetry,
    compatible,
    new_bundle,
    score_feature_row,
    score_snapshot,
)

__all__ = [
    "ModelBundle",
    "ModelTelemetry",
    "new_bundle",
    "score_feature_row",
    "score_snapshot",
    "save_bundle",
    "load_bundle",
    "load_or_new",
]


# --------------------------------------------------------------------------
# Persistence — one file, rewritten atomically. Bounded by construction.
#
# SECURITY NOTE ON PICKLE. River learners hold live sklearn-style objects with
# no stable serialisation format, so the checkpoint is a pickle. Unpickling
# executes code, so the trust boundary matters: this file is written only by
# this service, into systemd's StateDirectory. Under `DynamicUser=yes` that is
# /var/lib/private/mta-scan, mode 0700, owned by this unit's transient UID —
# no other service and no unprivileged user on the box can write it, and the
# unit itself runs with ProtectSystem=strict and no other writable path.
# It is never uploaded, never user-supplied, and never read from anywhere else.
# A corrupt or foreign file fails `isinstance(obj, ModelBundle)` and the
# service starts from a fresh model rather than trusting it.
# --------------------------------------------------------------------------


def save_bundle(path: str | Path, bundle: ModelBundle) -> Path:
    if not compatible(bundle):
        raise ValueError("Incompatible live scorer checkpoint")
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    bundle.telemetry.last_run_utc = (
        datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    )
    fd, tmp_name = tempfile.mkstemp(dir=str(target.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as handle:
            pickle.dump(bundle, handle, protocol=pickle.HIGHEST_PROTOCOL)
        os.replace(tmp_name, target)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise

    telemetry_path = target.parent / "telemetry.json"
    tmp_telemetry = telemetry_path.with_suffix(".json.tmp")
    tmp_telemetry.write_text(json.dumps(asdict(bundle.telemetry), indent=2), encoding="utf-8")
    os.replace(tmp_telemetry, telemetry_path)
    return target


def load_bundle(path: str | Path) -> Optional[ModelBundle]:
    target = Path(path)
    if not target.exists():
        return None
    try:
        with target.open("rb") as handle:
            obj = pickle.load(handle)
    except Exception:
        return None
    return obj if compatible(obj) else None


def load_or_new(path: str | Path) -> ModelBundle:
    return load_bundle(path) or new_bundle()
