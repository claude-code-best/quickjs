# TypeScript execution benchmarks

Start with the [Phosphor React SSR benchmark](phosphor/README.md) for a
real TSX project. It checks every SVG rendered by 1,512 components across
six weights. The [engine report](ENGINE.md) compares five VM changes with
the previous baseline and Bun, including precompiled JavaScript controls.

## Small fixtures

Each invocation starts a new process on the same TS or TSX source and measures
wall time through exit, including stdout capture. The harness runs one engine
at a time, rotates their order across all permutations and requires exit code
zero and exact expected stdout on **every** run. Run times include spawning,
loading, transpilation, JS execution and teardown. Inputs and filesystem caches
are warm after the initial rounds. These measurements apply to the listed
programs and machine, with substantial variation in the upper tail.

## Run the comparison

```sh
make -j4 qjs-ts
python3 benchmarks/typescript/run.py --bun bun --cache --json results.json
```

For the recorded four-way setup, build the first working implementation in a
separate worktree. Both revisions use the same QuickJS base.

```sh
git worktree add --detach ../qjs-first 75cff9ebf4873d82499a901909069d30eb8e407d
make -C ../qjs-first -j4 qjs-ts
taskset -c 2-5 python3 benchmarks/typescript/run.py --bun bun \
    --baseline ../qjs-first/qjs-ts --cache --warmup 8 --runs 96 --json results.json
```

Adjust the CPU list or omit `taskset` on other hosts. The optional `--cache`
adds a separate run of the current binary with a fresh cache directory shared
across rounds. Default `qjs-ts` runs leave the cache disabled. Bun uses its
defaults. No package installations or builds occur in the timed section.

## Linux x86-64 sample

The [raw samples](linux-x64.json) include binary hashes and system metadata.
The run used an Intel Xeon Platinum 8573C, Linux 6.18.64, glibc 2.41, GCC
14.2.0, rustc 1.101.0, Python 3.12.16, QuickJS 2026-06-04 and Bun 1.5.0.
The first build was `75cff9e` and the measured revision was `1c49f3a`.
Each cell is **median / p95 in milliseconds**, from 96 samples after eight
warmups. The p95 is the nearest-rank percentile. Lower is faster.

| Workload | First build | Current default | Current with cache | Bun |
| --- | ---: | ---: | ---: | ---: |
| Typed constant and print | 2.59 / 5.28 | 2.50 / 4.97 | 2.51 / 5.06 | 4.60 / 9.76 |
| 32 imported TS modules | 3.63 / 7.06 | 2.97 / 6.32 | 3.14 / 6.25 | 7.11 / 13.82 |
| 1,000 interfaces and typed rows | 6.81 / 11.40 | 6.66 / 11.34 | 4.26 / 7.70 | 7.21 / 14.22 |
| 300 JSX items, classic factory | 3.64 / 6.39 | 3.24 / 6.14 | 2.97 / 5.28 | 5.91 / 10.26 |
| 1,000,000 integer iterations | 72.81 / 88.38 | 72.12 / 80.51 | 72.69 / 86.74 | 17.47 / 30.09 |

The 32-module and TSX medians fell 18% and 11% from the first build.
The unstripped Linux executable shrank from 29,540,072 to 19,318,464
bytes. The cache reduced median time for the schema by 36% relative to
the current default. Only the schema and TSX files were large enough to
use the cache. Treat small differences on other rows as noise.
The TSX case compares an identical user-defined factory on both engines.
It checks the entire rendered string and does not measure a UI framework.

The integer loop took **4.13 times as long as Bun** in default mode.
A [separate control run](compute-control.json) compiled the very same loop
ahead of time with TypeScript 6.0.3 (`--noCheck --target esnext --module esnext`)
and timed `qjs -m compute.js` alongside both direct TS commands. With six
warmups and 48 samples per engine, the medians were 72.13 ms for stock
QuickJS, 65.72 ms for direct `qjs-ts` and 17.13 ms for Bun. The control
contains the emitted source. Both QuickJS paths remained slow on this
workload even when transpilation was taken out of the timed path.
The [follow-up experiment](ENGINE.md) isolates VM execution and measures the changes.
