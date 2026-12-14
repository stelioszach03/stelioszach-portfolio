"""Recheck parsed pilot candidates with the demo verifier. No network or generation.

The input hashes are pinned to the public openrouter-pilot-v1 release. Read
regular JSON members in memory, with no extraction. Only the aggregate counts,
two formal problems and selected typed moves leave this process.
"""

from __future__ import annotations

import argparse
from collections import Counter
import csv
import hashlib
from itertools import product
import json
from pathlib import Path
import re
import sys
import tarfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "vendor"))

from cegvr.candidate.types import CandidateOutput
from cegvr.candidate.verifier import verify_linear_candidate

ARCHIVE_HASH = "e4045552a34163290be183f9475d7bbb4888f14dc9a4d048e6b3cf530a47f08f"
PROBLEMS_HASH = "2476dfe4499fd18310fc80e5243c9caa38b2eb8d1bc9853cf18e10672ecd4529"
EPISODES_HASH = "804b24ff16c2bcf43dd62caf6c151c93bcd93b2be2c0edb86c291d5d7a9830ba"
TASK = "linear-sat-0063"
REPAIR = "linear-sat-0184"
SEEDS = (17, 29, 43)
PAIR = ("cd_vgs_core_rank", "multi_no_feedback")
ARMS = ("one_shot", "multi_generic_feedback", "multi_unsat_core_feedback", *PAIR)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def checked(path, expected):
    require(path.stat().st_size <= 16_000_000, "Unexpected file size")
    require(hashlib.sha256(path.read_bytes()).hexdigest() == expected, f"Hash mismatch for {path}")
    return path


def read_pilot(archive):
    with tarfile.open(checked(archive, ARCHIVE_HASH), "r|gz") as source:
        for item in source:
            match = re.fullmatch(r"(?:\./)?episodes/([0-9a-f]{20})/result\.json", item.name)
            if not match:
                continue
            require(item.isfile() and 0 < item.size <= 2_000_000, "Invalid member")
            episode = json.load(source.extractfile(item))
            require(episode["id"] == match[1], "Episode ID differs from archive path")
            yield episode


def replay(archive, source):
    problems = checked(source / "data/linear/problems.jsonl", PROBLEMS_HASH)
    tasks = {p["problem_id"]: p for p in map(json.loads, problems.read_text().splitlines())}
    episodes = checked(source / "artifacts/openrouter-pilot-v1/episodes.csv", EPISODES_HASH)
    with episodes.open(newline="") as stream:
        rows = {r["id"]: r for r in csv.DictReader(stream)}
    require(len(rows) == 750 and len(tasks) == 500, "Unexpected data shape")
    cells = {}
    traces = {str(seed): {} for seed in SEEDS}
    repair = []
    conflict_counts = Counter()
    conflict_episodes = set()
    counts = {name: Counter() for name in ("evaluated", "unused")}
    for case in read_pilot(archive):
        pid, seed, arm = case["problem_id"], case["seed"], case["arm"]
        problem = tasks[pid]
        row = rows.pop(case["id"])
        require(
            (pid, str(seed), arm, case["status"], problem["ground_truth"])
            == tuple(row[k] for k in ("problem_id", "seed", "arm", "episode_status", "ground_truth")),
            "Episode mismatch",
        )
        cells[pid, seed, arm] = int(row["success"])
        if case["status"] == "stopped":
            require(case["outcome"] is None and row["success"] == "0", "Unexpected stopped outcome")
            continue
        outcome = case["outcome"]
        generated = outcome["generated_candidates"]
        require(len(generated) == int(row["generated_candidates"]), "Missing candidate")
        require(sum(c["evaluated"] for c in generated) == int(row["evaluated_candidates"]), "Bad count")
        moves = []
        wins = 0
        for i, entry in enumerate(generated):
            parsed = entry["candidate_output"]
            evaluated = entry["evaluated"]
            candidate = None
            if parsed is None:
                # No attempt to repair or reparse raw provider output.
                code = "FAILED_SCHEMA_VALIDATION"
            else:
                candidate = CandidateOutput(**parsed)
                verdict = verify_linear_candidate(problem, candidate, timeout_ms=3000)
                code = verdict.verified_outcome
                require(code not in {"VERIFIER_UNKNOWN", "VERIFIER_TIMEOUT"}, "Unresolved verdict")
            if evaluated:
                require(code == entry["verified_outcome"], f"Replay differed in {case['id']}")
                wins += code == "CERTIFIED_" + problem["ground_truth"].upper()
            if not evaluated:
                require(wins == 1, "Skipped answer before success")
            counts["evaluated" if evaluated else "unused"][code] += 1
            if evaluated and code == "FAILED_CERTIFICATION":
                conflict_counts[arm] += 1
                if arm == PAIR[0]:
                    conflict_episodes.add(case["id"])
            if (pid == TASK and arm in PAIR) or (pid == REPAIR and arm == PAIR[0] and seed == 43):
                require((entry["round_index"], entry["candidate_index"]) ==
                        (len(moves) // 4 + 1, len(moves) % 4), "Unexpected trace order")
                move = {"code": code if evaluated else "SKIPPED"}
                if evaluated and candidate:
                    move["candidate"] = {"status": candidate.status}
                    if candidate.status == "sat":
                        values = candidate.assignment
                        require(set(values) == {v["name"] for v in problem["variables"]} and
                                all(type(n) is int and abs(n) <= 100 for n in values.values()), "Bad move")
                        move["candidate"]["assignment"] = values
                if pid == REPAIR and candidate and evaluated:
                    history = outcome["history"][i]
                    if entry["round_index"] == 2:
                        require(history["violated_constraint_ids"] == ["c3"], "Unexpected pilot conflict")
                        require(verdict.diagnostics["violated_constraint_ids"] == ["c3", "c6"],
                                "Unexpected assignment failures")
                    repair.append({"round": entry["round_index"], "slot": entry["candidate_index"] + 1, **move})
                moves.append(move)
        require(wins == int(row["success"]), "Certification mismatch")
        if pid == TASK and arm in PAIR:
            traces[str(seed)][arm] = moves
    ids = {pid for pid, _, _ in cells}
    require(not rows and len(ids) == 50 and set(product(ids, SEEDS, ARMS)) == set(cells), "Missing cells")
    sat = [(pid, seed) for pid in ids if tasks[pid]["ground_truth"] == "sat" for seed in SEEDS]
    left, right = PAIR
    diffs = Counter(cells[p, s, left] - cells[p, s, right] for p, s in sat)
    return {
        "counts": counts,
        "conflicts": {"per_arm": conflict_counts, "ranked_episodes": len(conflict_episodes)},
        "repair": {"answers": repair, "task": {k: tasks[REPAIR][k] for k in
                                             ("variables", "constraints", "problem_id")}},
        "sat": {a: sum(cells[p, s, a] for p, s in sat) for a in ARMS},
        "pairs": [diffs[1], diffs[0], diffs[-1]],
        "traces": traces,
        "task": {k: tasks[TASK][k] for k in ("variables", "constraints", "problem_id")},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("source", type=Path, help="Path to llm-smt-verifiable-reasoning")
    parser.add_argument("--check", action="store_true", help="Compare against published study data")
    args = parser.parse_args()
    data = replay(args.archive, args.source)
    if args.check:
        html = (HERE / "static/index.html").read_text()
        embedded = html.split('<script type="application/json" id="pilot-data">')[1].split("</script>")[0]
        require(data == json.loads(embedded), "Embedded payload differs from replay")
        print("Replay agrees with the embedded payload.")
    else:
        print(json.dumps(data, sort_keys=True, separators=(",", ":")).replace("<", r"\u003c"))


if __name__ == "__main__":
    main()
