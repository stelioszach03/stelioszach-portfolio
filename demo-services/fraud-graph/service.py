"""Score each payment against an independent copy of one synthetic history.

Each request scores the payment, computes an optional second transfer one minute
later in the private copy, and discards it. The separate Elliptic benchmark has
no access to visitor inputs. Its models are not used for interactive scores.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from copy import copy
from dataclasses import replace
from hashlib import sha256
from pathlib import Path
from typing import Literal

from async_worker import run_serialized

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from pydantic import BaseModel, Field

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "vendor"))

from app.services.graph_store import GraphStore, TxEvent  # noqa: E402
from app.services.scoring import FraudScoringService  # noqa: E402
from app.services.simulator import generate_stream  # noqa: E402

MODEL_PATH = str(HERE / "artifacts" / "models" / "edge_model.pt")
SEED_EVENTS = int(os.getenv("FG_SEED_EVENTS", "4000"))
SEED_RNG = int(os.getenv("FG_SEED_RNG", "42"))
MAX_EVENTS = int(os.getenv("FG_MAX_EVENTS", "20000"))
# All examples share the same fictional clock, even across service restarts.
CLOCK = datetime(2026, 1, 15, 12, tzinfo=timezone.utc)
if not 100 <= SEED_EVENTS < MAX_EVENTS-1 or SEED_EVENTS > 10000:
    raise ValueError("Invalid synthetic seed size")
BASELINE = f"sim-v2-{SEED_RNG}-{SEED_EVENTS}-" + sha256(Path(MODEL_PATH).read_bytes()).hexdigest()[:10]
MAX_BODY_BYTES = int(os.getenv("FG_MAX_BODY_BYTES", "16384"))
QUEUE_WAIT_S = float(os.getenv("FG_QUEUE_WAIT_S", "8"))

EXAMPLES = json.loads((HERE / "data" / "examples.json").read_text())["examples"]

app = FastAPI(
    title="fraud-graph",
    description="Graph-feature transaction scoring on a synthetic stream.",
    docs_url="/docs",
    openapi_url="/openapi.json",
)

# GraphStore and the NetworkX graph underneath it are plain mutable objects with no
# internal locking, and torch inference shares the process. One scorer at a time.
_score_slot = asyncio.Semaphore(1)

store = GraphStore(max_events=MAX_EVENTS)
scorer = FraudScoringService(store=store, model_path=MODEL_PATH)
def _seed_graph() -> None:
    """Initialize immutable transaction history. No inference is required for past events."""
    store.clear()
    stream=generate_stream(n=SEED_EVENTS,seed=SEED_RNG)
    shift=stream[-1].timestamp_utc-CLOCK
    for event in stream:
        event.timestamp_utc-=shift
        store.add_event(event)


class ScoreRequest(BaseModel):
    sender_id: str = Field(min_length=1, max_length=64)
    receiver_id: str = Field(min_length=1, max_length=64)
    amount: float = Field(gt=0, le=1e9, allow_inf_nan=False)
    currency: str = Field(default="USD", min_length=3, max_length=3)
    channel: Literal["wire", "ach", "card", "crypto", "cash"] = "wire"
    country_from: str = Field(default="US", min_length=2, max_length=2)
    country_to: str = Field(default="US", min_length=2, max_length=2)


@app.middleware("http")
async def limit_body(request: Request, call_next):
    declared = request.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared) > MAX_BODY_BYTES:
        return JSONResponse(
            {"detail": f"request body exceeds {MAX_BODY_BYTES} bytes"}, status_code=413
        )
    response = await call_next(request)
    response.headers["X-Service"] = "fraud-graph"
    return response


@app.exception_handler(RequestValidationError)
async def quiet_validation_errors(request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={
            "detail": [
                {"loc": err.get("loc"), "msg": err.get("msg"), "type": err.get("type")}
                for err in exc.errors()
            ]
        },
    )


@app.on_event("startup")
def startup() -> None:
    if scorer.model is None:
        # FraudScoringService swallows a failed load and falls back to heuristics
        # only. That would still answer 200 while quietly dropping the entire model
        # half of the demo, so fail loudly instead.
        raise RuntimeError(
            f"edge model not loaded from {MODEL_PATH}. "
            "Fix: .venv/bin/python train_model.py --output artifacts/models/edge_model.pt"
        )
    _seed_graph()


@app.get("/health", response_class=PlainTextResponse, tags=["meta"])
def health() -> str:
    return "ok"


def _examples_snapshot() -> dict:
    return {
        "examples": EXAMPLES,
        "graph": store.summary(at=CLOCK),
        "baseline": BASELINE,
        "model": {
            "path": Path(MODEL_PATH).name,
            "architecture": "EdgeMLP 14 -> 42 -> 21 -> 1, ReLU, CPU inference",
            "training_data": "synthetic stream, labels from a rule (not real fraud outcomes)",
            "blend": "final = max(heuristic, 0.85*heuristic + 0.15*model)",
        },
        "limits": {"seed_events":SEED_EVENTS,"mode":"isolated"},
    }


def _graph_snapshot() -> dict:
    return {**store.summary(at=CLOCK),"baseline":BASELINE,"mode":"isolated"}


async def _serialized_snapshot(function) -> dict:
    try:
        return await run_serialized(_score_slot, function, queue_timeout=QUEUE_WAIT_S)
    except asyncio.TimeoutError:
        raise HTTPException(503, "scorer busy, retry shortly") from None


@app.get("/api/examples", tags=["demo"])
async def examples() -> dict:
    return await _serialized_snapshot(_examples_snapshot)


@app.get("/api/graph", tags=["demo"])
async def graph_summary() -> dict:
    return await _serialized_snapshot(_graph_snapshot)


def _neighborhood_snapshot(sender: str, receiver: str, context=None) -> dict:
    """Small deterministic one-hop sample; called only while the score slot is held."""
    graph = (context if context is not None else store).graph
    focus = list(dict.fromkeys([sender, receiver]))
    candidates: set[str] = set()
    for account in focus:
        if account in graph:
            candidates.update(graph.successors(account))
            candidates.update(graph.predecessors(account))
    candidates.difference_update(focus)

    def link_count(account: str) -> int:
        return sum(int((graph.get_edge_data(a, account) or {}).get("count", 0))
                   + int((graph.get_edge_data(account, a) or {}).get("count", 0)) for a in focus)

    neighbors = sorted(candidates, key=lambda n: (-link_count(n), n))[:18-len(focus)]
    included = [n for n in focus + neighbors if n in graph]
    nodes = [{"id": n, "role": "both" if n == sender == receiver else
              "sender" if n == sender else "receiver" if n == receiver else "neighbor",
              "in_degree": int(graph.in_degree(n)), "out_degree": int(graph.out_degree(n))}
             for n in included]
    edges = []
    # Check only the bounded induced node set, never walk every edge in the store.
    for source in included:
        for target in included:
            data = graph.get_edge_data(source, target)
            if data is not None:
                edges.append({"source": source, "target": target,
                              "count": int(data.get("count", 0)),
                              "submitted_pair": source == sender and target == receiver})
    edges.sort(key=lambda e: (not e["submitted_pair"], -e["count"], e["source"], e["target"]))
    return {"snapshot": "isolated_after_payment", "nodes": nodes, "edges": edges[:36],
            "truncated": len(candidates) > len(neighbors) or len(edges) > 36,
            "node_limit": 18, "edge_limit": 36,
            "selection": "focus accounts plus one-hop neighbors ranked by link transaction count"}


def _loops(sender, receiver):
    """At most three examples of observed, time-ordered two-hop return paths."""
    if sender==receiver:
        return []
    start=CLOCK-timedelta(hours=1)
    last={}
    chains=[]
    for row in reversed(store.events):
        ts=row["timestamp_utc"]
        if ts<start:
            break
        a,b=row["sender_id"],row["receiver_id"]
        if b==sender and a not in (sender,receiver):
            last[a]=ts
        if a==receiver and b in last and ts<last[b]:
            chains.append(dict(via=b,first_s=int((CLOCK-ts).total_seconds()),second_s=int((CLOCK-last[b]).total_seconds())))
            del last[b]
            if len(chains)==3:
                break
    return chains


def _score(req: ScoreRequest) -> dict:
    # NetworkX copies attribute dicts. Seed attributes are scalars and past
    # event records are immutable during scoring. Never retain caller identifiers.
    snapshot=copy(store)
    snapshot.graph=store.graph.copy()
    snapshot.events=store.events.copy()
    snapshot.alerts=store.alerts.copy()
    local=copy(scorer)
    local.store=snapshot
    event = TxEvent(
        tx_id="SIM-CANDIDATE",
        sender_id=req.sender_id,
        receiver_id=req.receiver_id,
        amount=float(req.amount),
        currency=req.currency.upper(),
        channel=req.channel,
        country_from=req.country_from.upper(),
        country_to=req.country_to.upper(),
        timestamp_utc=CLOCK+timedelta(seconds=1),
    )
    payload = local.score(event)
    payload["baseline"]=BASELINE
    payload["return_paths"]=_loops(req.sender_id,req.receiver_id)
    payload["neighborhood"]=_neighborhood_snapshot(req.sender_id,req.receiver_id,snapshot)
    payload["graph_reset_after_snapshot"]=False
    payload["graph"]=snapshot.summary(at=event.timestamp_utc)
    again=local.score(replace(event,tx_id='SIM-REPEAT',timestamp_utc=event.timestamp_utc+timedelta(minutes=1)))
    payload["repeat"]={k:again[k] for k in ("risk_score","model_score","heuristic_score","features")}
    return payload


@app.post("/api/score", tags=["demo"])
async def score(req: ScoreRequest) -> dict:
    try:
        return await run_serialized(_score_slot, _score, req, queue_timeout=QUEUE_WAIT_S)
    except asyncio.TimeoutError:
        raise HTTPException(503, "scorer busy, retry shortly") from None


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(HERE / "static" / "index.html")
