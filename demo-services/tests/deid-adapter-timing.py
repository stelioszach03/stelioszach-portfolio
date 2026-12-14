"""Compare warmed adapter functions using the same three fictional examples.

Run from an environment with both adapters' pinned dependencies. The baseline
argument is a trusted local *adapter* directory from the earlier checkout.
"""

import argparse
import hashlib
import json
import math
import multiprocessing
from pathlib import Path
import platform
import sys
from time import perf_counter_ns


def worker(path, stream, cases):
    sys.path.insert(0, str(path))
    import service

    service.warm_up()
    for text in cases:
        service._analyse(text, "policy")
    stream.send("ready")
    while True:
        index = stream.recv()
        if index is None:
            return
        start = perf_counter_ns()
        service._analyse(cases[index], "policy")
        stream.send(perf_counter_ns() - start)


def receive(pipe):
    if not pipe.poll(45):
        raise RuntimeError("Adapter failed to respond in time")
    return pipe.recv()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    args = parser.parse_args()
    candidate = Path(__file__).resolve().parents[1] / "deid"
    cases = ["clinical", "billing", "referral"]
    items = json.loads((candidate / "data/examples.json").read_text())["examples"]
    texts = [next(x["text"] for x in items if x["id"] == key) for key in cases]
    paths = {"baseline": args.baseline.resolve(), "candidate": candidate}
    ctx = multiprocessing.get_context("spawn")
    processes = {}
    samples = {name: [] for name in paths}
    hashes = {}
    try:
        for name, path in paths.items():
            hashes[name] = hashlib.sha256(
                (path / "service.py").read_bytes()
            ).hexdigest()
            reader, child = ctx.Pipe()
            process = ctx.Process(target=worker, args=(path, child, texts))
            process.start()
            child.close()
            processes[name] = (reader, process)
            if receive(reader) != "ready":
                raise RuntimeError("Invalid startup message")
        for step in range(90):
            for name in list(paths)[:: 1 if step % 2 == 0 else -1]:
                reader = processes[name][0]
                reader.send(step % len(cases))
                samples[name].append(receive(reader))
    finally:
        for reader, process in processes.values():
            if process.is_alive():
                reader.send(None)
            process.join(3)
            if process.is_alive():
                process.terminate()
                process.join()
    summary = {
        k: {
            str(p): sorted(times)[math.ceil(len(times) * p / 100) - 1] / 1e6
            for p in (50, 95)
        }
        for k, times in samples.items()
    }
    print(
        json.dumps(
            dict(
                system=platform.system(),
                machine=platform.machine(),
                python=platform.python_version(),
                input_sha256=[hashlib.sha256(t.encode()).hexdigest() for t in texts],
                cases=cases,
                service_sha256=hashes,
                elapsed_ns=samples,
                latency_ms=summary,
            ),
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
