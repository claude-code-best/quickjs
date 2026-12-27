# Phosphor React SSR benchmark

This test loads the [Phosphor React SSR entry point](https://github.com/phosphor-icons/react/blob/81ac06f9bf4b4dedf9b8fead0a1ebd47c41d67ef/src/ssr/index.ts)
at version 2.1.10. It deduplicates aliases by component identity, sorts by
display name and calls React DOM's `renderToStaticMarkup` for 1,512 icons
in six weights. Both engines execute the original TS and TSX files.

From the repository root, use Python 3.11+, Git, npm, Bun and a built
`qjs-ts`. Choose an empty work directory outside the repository.

```sh
python3 benchmarks/typescript/phosphor/run.py --prepare --workdir ../phosphor-work
python3 benchmarks/typescript/phosphor/run.py --workdir ../phosphor-work \
    --qjs ./qjs-ts --bun bun --warmup 1 --runs 6 --json ../phosphor.json
```

Add `--baseline /path/to/previous/qjs-ts` to include an earlier build.
Preparation checks out the pinned commit and installs pinned dependencies.
Bun loads React 19.1.0 and React DOM from npm. QuickJS needs file-based
ES modules, so esbuild bundles only the required vendor exports using
React DOM's production browser server renderer. The bundle and a re-export
file provide the bare specifiers `react` and `react-dom/server` in the
working directory. This difference in dependency loading is part of the
end-to-end comparison.

Each sample starts a new process in production mode, including module
loading, transformation, rendering, stdout capture and exit. Engines
rotate the first position in each round. No installs occur during timing.
After each process exits the driver checks its exit code and hashes every
byte of stdout, including the final newline. The reference generated with
Bun 1.5.0 contains 9,072 SVG lines (5,333,709 bytes). Both engines must
match its fixed SHA-256 in every warmup and timed trial. The JSON report
includes input and executable hashes, individual timings and output digests,
median and nearest-rank p95 in milliseconds. Filesystem and runtime caches
may be warm.
