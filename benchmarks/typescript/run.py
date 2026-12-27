#!/usr/bin/env python3
"""Time direct TS/TSX execution against Bun with checked output on every run."""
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


UPSTREAM = "https://github.com/phosphor-icons/react.git"
REVISION = "81ac06f9bf4b4dedf9b8fead0a1ebd47c41d67ef"
PACKAGES = {"react": "19.3.1", "react-dom": "19.3.1", "scheduler": "0.28.0",
            "esbuild": "0.28.2", "zod": "4.6.7", "hono": "5.0.6"}
RENDER = Path(__file__).with_name("render.tsx")
PROJECTS = Path(__file__).with_name("projects.tsx")
# Bun 1.5.0 with the pinned dependencies, including the final newline.
GOLDEN = "029bc46707871191c2dc065082fe5b20e67ddd9e7be5e74dc3a7acb17626635b"


def prepare(root):
    root.mkdir(parents=True, exist_ok=True)
    if any(root.iterdir()):
        raise SystemExit("Choose an empty --phosphor for preparation")
    subprocess.run(["git", "init", "-q", "phosphor"], cwd=root, check=True)
    subprocess.run(["git", "fetch", "--depth=1", UPSTREAM, REVISION],
                   cwd=root / "phosphor", check=True)
    subprocess.run(["git", "checkout", "-q", "--detach", REVISION],
                   cwd=root / "phosphor", check=True)
    subprocess.run(["npm", "install", "--prefix", ".", "--no-save", "--no-audit",
                    "--no-fund", *(f"{name}@{version}" for name, version in PACKAGES.items())],
                   cwd=root, check=True)
    # React ships CommonJS. Give only QuickJS an ESM entry in this disposable
    # installation. Bun still selects the original package exports.
    vendor = (
        'export {createElement, Fragment, forwardRef} from "react";\n'
        'export {renderToStaticMarkup} from '
        '"./node_modules/react-dom/cjs/react-dom-server-legacy.browser.production.js";\n'
    )
    subprocess.run(["./node_modules/.bin/esbuild", "--bundle", "--format=esm",
                    '--define:process.env.NODE_ENV="production"', "--outfile=react"],
                   cwd=root, input=vendor, text=True, check=True)
    for name, key in (("react", "."), ("react-dom", "./server")):
        package = root / "node_modules" / name
        manifest = package / "package.json"
        data = json.loads(manifest.read_text())
        data["exports"][key] = {"quickjs": "./quickjs.mjs", **data["exports"][key]}
        manifest.write_text(json.dumps(data))
        (package / "quickjs.mjs").write_text('export * from "../../react";\n')
    # Keep the same vendor bundle available to pre-resolver --baseline builds.
    (root / "react-dom").mkdir()
    (root / "react-dom/server").write_text('export {renderToStaticMarkup} from "react"\n')
    for source in (RENDER, PROJECTS):
        shutil.copyfile(source, root / source.name)


def verify(root):
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=root / "phosphor", text=True).strip()

    if git("rev-parse", "HEAD") != REVISION or git("status", "--porcelain", "--", "src"):
        raise SystemExit("Expected the unmodified pinned Phosphor source")
    for name, version in PACKAGES.items():
        package = root / "node_modules" / name / "package.json"
        if not package.is_file() or json.loads(package.read_text())["version"] != version:
            raise SystemExit(f"Expected {name}@{version}")
    for source in (RENDER, PROJECTS):
        fixture = root / source.name
        if not fixture.is_file() or fixture.read_bytes() != source.read_bytes():
            raise SystemExit(f"Stale {source.name} in --phosphor")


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


def sample(binary, source, flags, expected_sha, env):
    start = time.perf_counter_ns()
    run = subprocess.run([binary, *flags, source.name], cwd=source.parent, capture_output=True,
                         timeout=180, env=env)
    elapsed = time.perf_counter_ns() - start
    actual = hashlib.sha256(run.stdout).hexdigest()
    if run.returncode or actual != expected_sha:
        raise SystemExit(f"{binary} {source.name} exited {run.returncode}, "
                         f"expected SHA-256 {expected_sha}, got {actual}\n"
                         + run.stderr.decode(errors="replace")[:2000])
    return elapsed / 1_000_000


def executable(name):
    path = shutil.which(name)
    if not path:
        raise SystemExit(f"Executable not found: {name}")
    return Path(path).absolute()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--phosphor", type=Path, metavar="DIR",
                        help="check Zod and Hono, then benchmark Phosphor SSR")
    parser.add_argument("--prepare", action="store_true",
                        help="install project fixtures into an empty --phosphor directory and exit")
    parser.add_argument("--qjs", default="./qjs-ts")
    parser.add_argument("--baseline", help="previous QuickJS binary")
    parser.add_argument("--bun", default="bun")
    parser.add_argument("--cache", action="store_true",
                        help="also measure qjs-ts with an initially empty --ts-cache directory")
    parser.add_argument("--warmup", type=int, default=5)
    parser.add_argument("--runs", type=int, default=30)
    parser.add_argument("--json", type=Path, help="save metadata and all samples in milliseconds")
    args = parser.parse_args()
    if args.prepare:
        if not args.phosphor:
            parser.error("--prepare requires --phosphor DIR")
        prepare(args.phosphor.resolve())
        return
    if args.phosphor:
        if not (args.phosphor / RENDER.name).is_file():
            parser.error("use --prepare --phosphor DIR before measuring")
        verify(args.phosphor)
    if args.warmup < 0 or args.runs < 1:
        parser.error("need --warmup >= 0 and --runs >= 1")

    engines = {"qjs": executable(args.qjs), "bun": executable(args.bun)}
    if args.baseline:
        engines["baseline"] = executable(args.baseline)
    if args.cache:
        engines["cached"] = engines["qjs"]
    report = {"platform": platform.platform(), "runs": args.runs, "warmup": args.warmup,
              "engines": {}, "cases": {}}
    if args.json:
        for label, binary in engines.items():
            flag = "--version" if label == "bun" else "--help"
            version = subprocess.run([binary, flag], capture_output=True, text=True).stdout
            report["engines"][label] = {"version": version.splitlines()[0] if version else None,
                                        "sha256": hashlib.sha256(binary.read_bytes()).hexdigest()}
    env = None
    flags = {}
    if args.phosphor:
        report.update(phosphor=REVISION, packages=PACKAGES)
        # Check the same assertions on current engines, outside the timed SSR runs.
        env = dict(os.environ, NODE_ENV="production")
        flags["bun"] = ["--no-install"]
        expected = hashlib.sha256(b"Zod and Hono ok\n").hexdigest()
        for label in ("bun", "qjs"):
            sample(engines[label], args.phosphor / PROJECTS.name, flags.get(label, []), expected, env)
        print("Zod and Hono ok (Bun and qjs-ts)")
    print(f"{'fixture':<15} {'engine':<11} {'median ms':>10} {'p95 ms':>10}")
    labels = list(engines)
    # Rotate each ordering of the other engines so short runs are balanced too.
    orders = []
    for rest in itertools.permutations(labels[1:]):
        order = (labels[0], *rest)
        orders.extend(order[i:] + order[:i] for i in range(len(order)))
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        if args.cache:
            (root / "cache").mkdir(mode=0o700)
            flags["cached"] = ["--ts-cache", str(root / "cache")]
        if args.phosphor:
            cases = [(args.phosphor / RENDER.name, GOLDEN)]
        else:
            cases = ((source, hashlib.sha256(expected).hexdigest())
                     for source, expected in fixtures(root))
        for source, expected_sha in cases:
            samples = {k: [] for k in labels}
            for i in range(-args.warmup, args.runs):
                # Each engine has every position and predecessor equally often
                # over a full permutation cycle.
                for label in orders[i % len(orders)]:
                    elapsed = sample(engines[label], source, flags.get(label, []), expected_sha, env)
                    if i >= 0:
                        samples[label].append(elapsed)
            case = report["cases"][source.name] = {"stdout_sha256": expected_sha}
            for label, times in samples.items():
                median = statistics.median(times)
                p95 = sorted(times)[math.ceil(len(times) * 0.95) - 1]
                case[label] = {"median_ms": median, "p95_ms": p95, "samples_ms": times}
                print(f"{source.name:<15} {label:<11} {median:10.3f} {p95:10.3f}", flush=True)
    if args.json:
        args.json.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
