#!/usr/bin/env python3
"""Prepare or time the full Phosphor React SSR source tree. See README.md."""
import argparse
import hashlib
import json
import math
import os
import platform
import shutil
import statistics
import subprocess
import time
from pathlib import Path

UPSTREAM = "https://github.com/phosphor-icons/react.git"
REVISION = "81ac06f9bf4b4dedf9b8fead0a1ebd47c41d67ef"
PACKAGES = {"react": "19.1.0", "react-dom": "19.1.0", "scheduler": "0.26.0", "esbuild": "0.28.2"}
RENDER = Path(__file__).with_name("render.tsx")
# Bun 1.5.0 with the pinned dependencies, including the final newline.
GOLDEN = "029bc46707871191c2dc065082fe5b20e67ddd9e7be5e74dc3a7acb17626635b"


def prepare(root):
    root.mkdir(parents=True, exist_ok=True)
    if any(root.iterdir()):
        raise SystemExit("Choose an empty --workdir for preparation")
    subprocess.run(["git", "init", "-q", "phosphor"], cwd=root, check=True)
    subprocess.run(["git", "fetch", "--depth=1", UPSTREAM, REVISION],
                   cwd=root / "phosphor", check=True)
    subprocess.run(["git", "checkout", "-q", "--detach", REVISION],
                   cwd=root / "phosphor", check=True)
    subprocess.run(["npm", "install", "--prefix", ".", "--no-save", "--no-audit",
                    "--no-fund", *(f"{name}@{version}" for name, version in PACKAGES.items())],
                   cwd=root, check=True)
    # qjs-ts resolves bare imports as files in cwd. Adapt only the npm dependencies.
    vendor = (
        'export {createElement, Fragment, forwardRef} from "react";\n'
        'export {renderToStaticMarkup} from '
        '"./node_modules/react-dom/cjs/react-dom-server-legacy.browser.production.js";\n'
    )
    subprocess.run(["./node_modules/.bin/esbuild", "--bundle", "--format=esm",
                    '--define:process.env.NODE_ENV="production"', "--outfile=react"],
                   cwd=root, input=vendor, text=True, check=True)
    (root / "react-dom").mkdir()
    (root / "react-dom/server").write_text('export {renderToStaticMarkup} from "react"\n')
    shutil.copyfile(RENDER, root / RENDER.name)


def verify(root):
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=root / "phosphor", text=True).strip()

    if git("rev-parse", "HEAD") != REVISION or git("status", "--porcelain", "--", "src"):
        raise SystemExit("Expected the unmodified pinned Phosphor source")
    for name, version in PACKAGES.items():
        package = root / "node_modules" / name / "package.json"
        if json.loads(package.read_text())["version"] != version:
            raise SystemExit(f"Expected {name}@{version}")
    if (root / RENDER.name).read_bytes() != RENDER.read_bytes():
        raise SystemExit("Stale render.tsx in --workdir")


def executable(name):
    path = shutil.which(name)
    if not path:
        raise SystemExit(f"Could not find executable {name}")
    return Path(path).absolute()


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def sample(label, binary, root):
    cmd = [binary, "--no-install", RENDER.name] if label == "bun" else [binary, RENDER.name]
    env = dict(os.environ, NODE_ENV="production")
    start = time.perf_counter_ns()
    run = subprocess.run(cmd, cwd=root, env=env, capture_output=True, timeout=180)
    elapsed = (time.perf_counter_ns() - start) / 1e6
    sha = hashlib.sha256(run.stdout).hexdigest()
    if run.returncode or sha != GOLDEN:
        raise SystemExit(f"{label}: exit {run.returncode}, {len(run.stdout)} bytes, "
                         f"SHA-256 {sha}, expected {GOLDEN}\n{run.stderr.decode(errors='replace')[:2000]}")
    return {"ms": elapsed, "stdout_sha256": sha}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workdir", type=Path, required=True)
    parser.add_argument("--prepare", action="store_true", help="install fixtures and exit")
    parser.add_argument("--qjs", default="./qjs-ts")
    parser.add_argument("--baseline")
    parser.add_argument("--bun", default="bun")
    parser.add_argument("--runs", type=int, default=6)
    parser.add_argument("--warmup", type=int, default=1)
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    root = args.workdir.resolve()
    if args.prepare:
        prepare(root)
        return
    if args.runs < 1 or args.warmup < 0:
        parser.error("need --runs >= 1 and --warmup >= 0")
    if not (root / RENDER.name).is_file():
        parser.error("prepare an empty --workdir with --prepare before measuring")
    verify(root)
    binaries = {"bun": executable(args.bun), "qjs": executable(args.qjs)}
    if args.baseline:
        binaries["baseline"] = executable(args.baseline)
    report = {
        "platform": platform.platform(), "phosphor": REVISION, "packages": PACKAGES,
        "cpu_affinity": sorted(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else None,
        "workload": "1512 icons x 6 weights", "golden_sha256": GOLDEN,
        "input_sha256": {p: digest(root / p) for p in ["react", "react-dom/server", RENDER.name]},
        "runs": args.runs, "warmup": args.warmup, "engines": {},
    }
    engines = report["engines"]
    for label, binary in binaries.items():
        flag = "--version" if label == "bun" else "--help"
        version = subprocess.run([binary, flag], capture_output=True, text=True).stdout.splitlines()
        engines[label] = {"version": version[0], "sha256": digest(binary), "samples": []}
    order = list(binaries)
    for i in range(-args.warmup, args.runs):
        k = i % len(order)
        for label in order[k:] + order[:k]:
            result = sample(label, binaries[label], root)
            if i >= 0:
                engines[label]["samples"].append(result)
    for label, data in engines.items():
        times = sorted(row["ms"] for row in data["samples"])
        data["median_ms"] = statistics.median(times)
        data["p95_ms"] = times[math.ceil(len(times) * .95) - 1]
        print(f"{label:<10} median {data['median_ms']:9.2f} ms   p95 {data['p95_ms']:9.2f} ms")
    if args.json:
        args.json.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
