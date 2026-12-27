#!/usr/bin/env python3
"""Compare direct TS/TSX execution. Every sample includes process startup and exit.

Run from the repository root after building qjs-ts:
    python3 benchmarks/typescript/run.py --bun bun --json results.json
Add --baseline PATH to measure a previous qjs-ts binary in the same rounds.
"""

import argparse
import hashlib
import itertools
import json
import math
import os
import platform
import shutil
import statistics
import subprocess
import tempfile
import time
from pathlib import Path


def fixtures(root):
    """Generate identical inputs for all engines. Oracles are independent of them."""
    def entry(name, source, expected):
        path = root / name
        path.write_text(source, encoding="utf-8")
        return path, f"{expected}\n".encode()

    yield entry("startup.ts", "const answer: number = 42; console.log(answer);\n", 42)

    imports = []
    for i in range(32):
        (root / f"part{i}.ts").write_text(
            f"export const add = (x: number): number => x + {i};\n", encoding="utf-8")
        imports.append(f'import {{ add as add{i} }} from "./part{i}.ts";\n')
    calls = " + ".join(f"add{i}(1)" for i in range(32))
    yield entry("modules.ts", "".join(imports) + f"console.log({calls});\n", sum(range(1, 33)))

    # A generated schema and a table of corresponding values.
    types = "".join(
        f'interface Row{i} {{ readonly id: {i}; name: string; meta?: Record<string, unknown> }}\n'
        for i in range(1000))
    rows = "".join(
        f'  {{ id: {i}, name: "row {i}" }} satisfies Row{i},\n' for i in range(1000))
    yield entry("schema.ts", types + "const rows = [\n" + rows + "];\n"
                "console.log(rows.reduce((sum, row) => sum + row.id, 0));\n", sum(range(1000)))

    # Explicit classic mode avoids an implicit dependency on React.
    factory = """\
/** @jsxRuntime classic */
/** @jsx h */
function h(tag: string, props: { id: number } | null, ...children: string[]): string {
    const attr = props ? ` id="${props.id}"` : "";
    return `<${tag}${attr}>${children.join("")}</${tag}>`;
}
"""
    items = "".join(f"  <li id={{{i}}}>Row {i}</li>\n" for i in range(300))
    html = "".join(f'<li id="{i}">Row {i}</li>' for i in range(300))
    yield entry("list.tsx", factory + "const view = <ul>\n" + items + "</ul>;\n"
                "console.log(view);\n", f"<ul>{html}</ul>")

    yield entry("compute.ts", """\
let x: number = 1;
for (let i = 0; i < 1000000; i++)
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
console.log(x);
""", 366300225)


def sample(binary, source, expected, flags):
    start = time.perf_counter_ns()
    run = subprocess.run([binary, *flags, source.name], cwd=source.parent, capture_output=True,
                         timeout=30)
    elapsed = time.perf_counter_ns() - start
    if run.returncode or run.stdout != expected:
        raise SystemExit(f"{binary} {source.name} exited {run.returncode}, "
                         f"expected {expected[:120]!r}, got {run.stdout[:120]!r}\n"
                         + run.stderr.decode(errors="replace"))
    return elapsed / 1_000_000


def executable(name):
    path = shutil.which(name)
    if not path:
        raise argparse.ArgumentTypeError(f"executable not found: {name}")
    return Path(path).absolute()


def describe(label, binary):
    # QuickJS --help prints the version but exits with status 1.
    flag = "--version" if label == "bun" else "--help"
    info = subprocess.run([binary, flag], capture_output=True, text=True)
    digest = hashlib.sha256()
    with binary.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return {"version": info.stdout.splitlines()[0] if info.stdout else None,
            "sha256": digest.hexdigest()}


def cpu_model():
    if Path("/proc/cpuinfo").is_file():
        with open("/proc/cpuinfo") as handle:
            for line in handle:
                if line.startswith("model name"):
                    return line.partition(":")[2].strip()
    return platform.processor()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qjs", type=executable, default="./qjs-ts")
    parser.add_argument("--baseline", type=executable, help="previous QuickJS binary")
    parser.add_argument("--bun", type=executable, default="bun")
    parser.add_argument("--cache", action="store_true",
                        help="also measure qjs-ts with an initially empty --ts-cache directory")
    parser.add_argument("--warmup", type=int, default=5)
    parser.add_argument("--runs", type=int, default=30)
    parser.add_argument("--json", type=Path, help="save metadata and all samples in milliseconds")
    args = parser.parse_args()
    if args.warmup < 0 or args.runs < 1:
        parser.error("need --warmup >= 0 and --runs >= 1")

    engines = {"qjs": args.qjs, "bun": args.bun}
    if args.baseline:
        engines["baseline"] = args.baseline
    if args.cache:
        engines["cached"] = args.qjs
    report = {
        "platform": platform.platform(), "cpu": cpu_model(), "python": platform.python_version(),
        "runs": args.runs, "warmup": args.warmup,
        "cpu_affinity": sorted(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else None,
        "engines": {k: describe(k, v) for k, v in engines.items()},
        "cases": {},
    }
    print(f"{'fixture':<15} {'engine':<11} {'median ms':>10} {'p95 ms':>10}")
    labels = list(engines)
    # Rotate each ordering of the other engines so short runs are balanced too.
    orders = []
    for rest in itertools.permutations(labels[1:]):
        order = (labels[0], *rest)
        orders.extend(order[i:] + order[:i] for i in range(len(order)))
    with tempfile.TemporaryDirectory() as directory:
        if args.cache:
            (Path(directory) / "cache").mkdir(mode=0o700)
            report["engines"]["cached"]["flags"] = ["--ts-cache", "cache"]
        for source, expected in fixtures(Path(directory)):
            samples = {k: [] for k in labels}
            for i in range(-args.warmup, args.runs):
                # Each engine has every position and predecessor equally often
                # over a full permutation cycle.
                for label in orders[i % len(orders)]:
                    flags = report["engines"][label].get("flags", [])
                    elapsed = sample(engines[label], source, expected, flags)
                    if i >= 0:
                        samples[label].append(elapsed)
            case = report["cases"][source.name] = {}
            for label, times in samples.items():
                median = statistics.median(times)
                p95 = sorted(times)[math.ceil(len(times) * 0.95) - 1]
                case[label] = {"median_ms": median, "p95_ms": p95, "samples_ms": times}
                print(f"{source.name:<15} {label:<11} {median:10.3f} {p95:10.3f}", flush=True)
    if args.json:
        args.json.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
