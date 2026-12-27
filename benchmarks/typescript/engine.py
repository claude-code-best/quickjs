#!/usr/bin/env python3
"""Linux/macOS controls for the integer loop. See ENGINE.md."""
import argparse
import itertools
import json
import os
import random
import resource
import statistics
import subprocess
import tempfile
import time
from pathlib import Path

from run import describe, executable, fixtures


def cpu_seconds():
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    return usage.ru_utime + usage.ru_stime


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--js", type=executable, nargs="+", required=True,
                        help="one or more qjs binaries in revision order")
    parser.add_argument("--ts", type=executable, required=True, help="baseline qjs-ts")
    parser.add_argument("--bun", type=executable, default="bun")
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    results = {}
    with tempfile.TemporaryDirectory() as temp:
        path, expected = next(pair for pair in fixtures(Path(temp)) if pair[0].name == "compute.ts")
        js = path.with_suffix(".js")
        subprocess.run(["tsc", "--noCheck", "--target", "esnext", "--module", "esnext",
                        "--outDir", temp, path], check=True)
        results["source"] = js.read_text()
        results["tsc"] = subprocess.check_output(["tsc", "--version"], text=True).strip()
        normal = os.environ.copy()
        normal.pop("BUN_JSC_useJIT", None)
        no_jit = dict(normal, BUN_JSC_useJIT="false")
        commands = {
            "js": ([args.js[0], "-m", js], normal),
            "ts": ([args.ts, path], normal),
            "bun": ([args.bun, path], normal),
            "bun-no-jit": ([args.bun, path], no_jit),
        }
        for i, binary in enumerate(args.js):
            commands[f"qjs-{i}"] = ([binary, "-m", js], normal)
        for key, (command, _) in commands.items():
            info = describe("bun" if key.startswith("bun") else "qjs", command[0])
            results[key] = dict(info, wall_ms=[], cpu_ms=[])

        def measure(labels, warmup):
            for label in labels:
                command, env = commands[label]
                cpu = cpu_seconds()
                start = time.perf_counter_ns()
                output = subprocess.check_output(command, env=env, timeout=30)
                wall = (time.perf_counter_ns() - start) / 1e6
                cpu = (cpu_seconds() - cpu) * 1000
                if output != expected:
                    raise SystemExit(f"{label} output mismatch: {output[:120]!r}")
                if not warmup:
                    results[label]["wall_ms"].append(round(wall, 3))
                    results[label]["cpu_ms"].append(round(cpu, 3))

        controls = list(itertools.permutations(["js", "ts", "bun", "bun-no-jit"]))
        for i in range(-4, len(controls)):
            measure(controls[i], i < 0)
        # Rotate the first position fairly across builds, even with many stages.
        order = [f"qjs-{i}" for i in range(len(args.js))]
        rng = random.Random(301)
        for cycle in range(-1, (24 + len(order) - 1) // len(order)):
            rng.shuffle(order)
            for i in range(len(order)):
                measure(order[i:] + order[:i], cycle < 0)

    print("engine        samples   wall ms    CPU ms")
    for key in commands:
        cpu, wall = (results[key][field] for field in ("cpu_ms", "wall_ms"))
        print(f"{key:<13} {len(cpu):7d} {statistics.median(wall):9.3f} {statistics.median(cpu):9.3f}")
    if args.json:
        args.json.write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    main()
