# Running TypeScript and TSX with QuickJS

Build the optional `qjs-ts` executable on Linux with Make, a C compiler and
a current stable Rust toolchain (Oxc 0.164 requires Rust 1.98 or later).
Cargo downloads the locked dependencies on the first build. The executable
embeds Oxc and runs the resulting JavaScript in QuickJS. It needs no Node,
Bun, tsc or background process to run scripts.

```sh
make -j4 qjs-ts
./qjs-ts tests/typescript/main.ts 'two words' --flag
./qjs-ts tests/typescript/automatic.tsx
```

The examples print `ts ok` and `automatic ok`. The existing `make qjs`,
`qjsc` and `libquickjs.a` targets keep their C-only build.

## Execution model

- Files ending in `.ts`, `.mts` and `.tsx` run as ES modules. This covers
  entry points, static imports, dynamic imports and QuickJS workers. Arguments
  are available as `scriptArgs`. Standard QuickJS modules `std` and `os`
  remain available.
- Oxc parses UTF-8, binds names, erases types, elides type-only imports and
  lowers enums, namespaces, parameter properties and JSX. Syntax and binding
  errors can still fail compilation. A value assigned to the wrong declared
  type can execute. There is no type checker or project-wide compilation.
- For local relative and absolute imports, existing files take precedence.
  An omitted extension probes `.ts`, `.tsx`, `.mts`, `.js` and `.mjs` in that
  order, then the same extensions on `index`. A missing `.js` can resolve to
  `.ts` or `.tsx`, and `.mjs` to `.mts`. File paths are canonicalized before
  module lookup. Keep the source suffix on symlink targets.
- TSX uses an embedded automatic JSX runtime that creates element objects
  with `type`, `key` and `props`. It does not render components or provide
  React, hooks or a DOM. For a custom classic factory use leading comments
  `/** @jsxRuntime classic */` and `/** @jsx h */`, plus `/** @jsxFrag Fragment */`
  for fragments. For an automatic runtime use `/** @jsxImportSource ./ui */`
  and export `jsx`, `jsxs` and `Fragment` from `./ui/jsx-runtime.ts`.
- TypeScript parser errors include the source filename and location. Runtime
  stack locations refer to the emitted JavaScript. QuickJS memory and stack
  limit flags only govern the VM. Transpiler allocations are separate.

The supported scope is direct execution of current stable TypeScript source using the
JavaScript features implemented by this QuickJS version. Declaration files,
CommonJS, Node or Bun APIs, npm resolution, tsconfig paths, decorators and
`import defer` are outside this implementation. `-e`, the REPL, `-I`,
`--script` and `std.loadScript` retain JavaScript semantics.

## Optional cache

By default the CLI writes no generated files. To reuse generated JavaScript
for repeated runs, give it an existing private directory you own.

```sh
mkdir -m 700 .qjs-cache
./qjs-ts --ts-cache .qjs-cache app.ts
```

Choose a trusted directory outside shared or untrusted projects. Generated
code can contain sensitive literals. Entries are checked against source
content, transform code, dependency versions, path and generated output.
The checksum detects corruption but cannot authenticate the directory owner.
Changed or damaged entries are recompiled and replaced atomically. Each path
uses one file. Inputs smaller than 4096 bytes bypass the cache. Delete the
directory to discard it. The cache stores no QuickJS bytecode.

## Tests and benchmarks

```sh
make test-typescript
make test-typescript-compat TSC=tsc
make bench-typescript BENCH_ARGS="--cache"
```

The compatibility test compares direct TSX execution with the latest stable TypeScript compiler
`--noCheck` output run by stock QuickJS. The benchmarks require Python 3
and Bun. They check stdout on every run, rotate engine order and measure
from process start through exit. Use `--baseline PATH` to include an older
qjs-ts binary or `--json PATH` to save samples.

For the [Phosphor React](https://github.com/phosphor-icons/react/tree/81ac06f9bf4b4dedf9b8fead0a1ebd47c41d67ef)
SSR benchmark, prepare an empty directory once with Git and npm.
Bun loads the npm packages directly. QuickJS uses the same React and
React DOM versions bundled as ES modules. Both run the unmodified TSX
source and must match the reference output for 1,512 icons in six weights.

```sh
python3 benchmarks/typescript/run.py --prepare --phosphor ../phosphor-work
python3 benchmarks/typescript/run.py --phosphor ../phosphor-work --warmup 1 --runs 6
```
