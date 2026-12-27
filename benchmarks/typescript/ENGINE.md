# QuickJS execution and Phosphor React SSR

The primary workload is [Phosphor React 2.1.10](phosphor/README.md).
It imports the public SSR entry point, including 1,512 TSX components,
1,512 TSX definitions and the shared SSR base. The pinned repository
contains 4,542 TSX files in total. Each engine renders all 1,512 unique
icons in six weights with React DOM 19.1.0. All runs matched the same
9,072 SVGs, including whitespace and the final newline (5,333,709 bytes).
The benchmark prepares an ESM adapter for QuickJS's React dependencies.
It leaves all Phosphor sources untouched. Bun loads React through npm.
The comparison includes that difference in dependency loading.

## End-to-end results

Linux x86-64, Xeon Platinum 8573C, CPUs 2–5, GCC 14.2.0 -O2, QuickJS
2026-06-04 and Bun 1.5.0. Values are median / nearest-rank p95 in ms.
Each sample times a new process through exit, including stdout capture.
The two QuickJS builds used the same flags with the optional TS cache off.
Every run checks the output. See [all samples and binary hashes](engine-results.json).

| Workload | Before 0d9c68b | After 06b5338 | Bun |
| --- | ---: | ---: | ---: |
| Phosphor SSR | 3290.35 / 3381.43 | 1758.33 / 1808.62 | 520.68 / 594.13 |
| 1M integer iterations | 71.62 / 87.99 | 48.63 / 65.50 | 16.10 / 28.17 |
| Startup | 2.14 / 3.13 | 2.18 / 2.61 | 3.82 / 4.83 |
| 32 imports | 3.38 / 4.89 | 3.19 / 5.57 | 7.06 / 12.52 |
| 1,000 types and rows | 7.88 / 13.21 | 8.03 / 12.38 | 8.94 / 13.08 |
| 300 JSX items | 4.89 / 9.77 | 4.87 / 11.63 | 8.08 / 21.53 |

Phosphor took 46.6% less time in the final comparison, winning all six
rounds. Six samples make its p95 the maximum. The loop took 32.1% less
time, winning 47 of 48 rounds. The elapsed-time ratios to Bun went from
6.32× to 3.38× for Phosphor and from 4.45× to 3.02× for the loop.
The small changes in the other rows are hard to separate from noise.

## Where the time went

The earlier 48-round result was 70.44 ms vs 15.10 ms, about 4.66×.
The loop repeatedly evaluates
`x = (Math.imul(x, 1664525) + 1013904223) >>> 0` starting from 1.
It prints 366300225. The baseline interpreter dispatches 21 instructions
per full iteration, including dynamic method lookup, a native call and
checked local and closure updates. Of one million inputs to imul, 500,492
exceed INT32_MAX and are stored as doubles. In 236,134 additions the
signed sum exceeds INT32_MAX, triggering a double result and a generic
shift conversion in the original VM.

In a separate control block, median child CPU times were 95.18 ms for
baseline QuickJS on JS emitted by TypeScript 6.0.3, 97.42 ms for direct TS,
24.42 ms for Bun and 88.88 ms for Bun with `BUN_JSC_useJIT=false`.
The small JS/TS difference and the change when disabling Bun's JIT point
to execution as the main source of the gap. Disabling JIT changes several
execution decisions and does not isolate any single optimization.

A Linux SIGPROF sample every 1 ms of CPU time on a longer 100M-iteration
JS run gave 2,979 samples. The top symbols mapped by addr2line included
JS_CallInternal (51.5%), JS_FreeValue (6.9%), find_own_property (6.0%),
JS_ToInt32Free (5.5%) and js_call_c_function (5.4%). These are sampled
instruction locations, including inlined code. Timed runs used no profiler.

Phosphor showed a different bottleneck. In a full baseline render, 35.6%
of 1,065 samples fell in find_resolve_entry. Building the namespace from
many star exports repeatedly walked the module graph for each name and
linearly scanned previously visited entries. Remembering the defining
module of a unique local export avoids that repeated search. Collisions
and indirect exports still go through normal resolution. The regression
tests exercise a cycle, live updates, a diamond, explicit overrides,
namespace aliases, default exclusion and ambiguous exports.

## Measurements after each change

Each row compares the preceding build and that revision in the same run.
The last column is a separate interleaved experiment running identical
precompiled JS on all six C-only builds. All values are medians in ms.

| Revision and change | Phosphor before → after / Bun | Loop before → after / Bun | JS CPU |
| --- | ---: | ---: | ---: |
| 0d9c68b starting point | — | — | 63.41 |
| 838aea2 fold discarded updates, 21 → 16 instructions | 3625.63 → 3923.59 / 550.36 | 306.20 → 267.79 / 54.05 | 55.82 |
| 4d0a485 reuse unique star exports | 3179.26 → 1618.30 / 471.07 | 55.87 → 54.40 / 13.03 | 55.39 |
| efc3af8 dispatch native calls directly | 1592.90 → 1625.25 / 464.72 | 54.48 → 52.58 / 13.15 | 52.93 |
| cffa07a fuse integer addition and word conversion | 1975.21 → 1567.97 / 601.70 | 55.90 → 46.49 / 12.02 | 47.77 |
| 06b5338 speed up int32 conversions | 2891.46 → 2270.11 / 615.49 | 54.88 → 48.98 / 13.01 | 43.23 |

For each change we ran the full five-fixture suite with four warmups and
24 measured rounds (30 for the last change), plus Phosphor with one warmup
and three rounds. Host load varied considerably between runs, especially
in the first round of development. Use the final comparison for total
improvement. Adding the individual percentages would be misleading.

## Reproduce

Use an empty directory beside the repository for Phosphor. From the final
checkout, build the earlier revisions as separate worktrees. The intermediate
C-only binaries are needed only for the CPU breakdown. Build qjs-ts too at
each intermediate revision to repeat the pairwise comparisons.

```sh
make -j4 CONFIG_WERROR=y qjs qjs-ts
for rev in 0d9c68b 838aea2 4d0a485 efc3af8 cffa07a; do
    git worktree add --detach "../qjs-$rev" "$rev"
    make -C "../qjs-$rev" -j4 CONFIG_WERROR=y qjs
done
make -C ../qjs-0d9c68b -j4 CONFIG_WERROR=y qjs-ts
python3 benchmarks/typescript/phosphor/run.py --prepare --workdir ../phosphor-work
taskset -c 2-5 python3 benchmarks/typescript/phosphor/run.py \
    --workdir ../phosphor-work --baseline ../qjs-0d9c68b/qjs-ts \
    --warmup 1 --runs 6 --json ../phosphor.json
taskset -c 2-5 python3 benchmarks/typescript/run.py \
    --baseline ../qjs-0d9c68b/qjs-ts --warmup 6 --runs 48 --json ../direct.json
taskset -c 2-5 python3 -B benchmarks/typescript/engine.py \
    --js ../qjs-0d9c68b/qjs ../qjs-838aea2/qjs ../qjs-4d0a485/qjs \
         ../qjs-efc3af8/qjs ../qjs-cffa07a/qjs ./qjs \
    --ts ../qjs-0d9c68b/qjs-ts --json ../controls.json
```

Adjust the CPU list to your host. The controls require tsc 6 on PATH
and a Python platform with resource.getrusage. They sum user and system
CPU time across child processes. The four-way comparison runs all 24
orderings after four warmups. The six-way comparison rotates starting
positions after shuffling each cycle with a fixed seed. It uses one warmup
cycle and four measured cycles (24 samples per build). Compare times
within each block, since CPU frequency and competing workloads can change.
