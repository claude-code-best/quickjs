# Running TypeScript and TSX with QuickJS

Build the optional `qjs-ts` executable on Linux with Make, a C compiler,
stable Rust (1.98 or newer) and libcurl development headers (7.85 or newer,
e.g. `libcurl4-openssl-dev` on Ubuntu). Cargo downloads the locked dependencies
on the first build. The executable embeds Oxc and runs the resulting JavaScript
in QuickJS. Only network requests load `libcurl.so.4`. Scripts need no Node,
Bun, tsc or background process.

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
- Install ESM dependencies into `node_modules` before execution. Bare names,
  scoped names, subpaths and package `#imports` resolve from the importing
  file. Conditional exports use package order with `quickjs`, `import` and
  `default`. Packages without exports use `module` before `main`. An export
  targeting a missing `.js` or `.mjs` can resolve to TypeScript as above.
- TSX uses an embedded automatic JSX runtime that creates production React
  19 elements with `type`, `key`, `ref` and `props`. The createElement path
  handles default props when an explicit key follows a spread. The runtime
  does not render components or provide React, hooks or a DOM. For a custom
  classic factory use leading comments
  `/** @jsxRuntime classic */` and `/** @jsx h */`, plus `/** @jsxFrag Fragment */`
  for fragments. For an automatic runtime use `/** @jsxImportSource ./ui */`
  and export `jsx`, `jsxs` and `Fragment` from `./ui/jsx-runtime.ts`.
- TypeScript parser errors include the source filename and location. Runtime
  stack locations refer to the emitted JavaScript. QuickJS memory and stack
  limit flags only govern the VM. Transpiler allocations are separate.

The supported scope is direct execution of current stable TypeScript source using the
JavaScript features implemented by this QuickJS version. Declaration files,
CommonJS, Node or Bun APIs, tsconfig paths, decorators and
`import defer` are outside this implementation. `-e`, the REPL, `-I`,
`--script` and `std.loadScript` retain JavaScript semantics.

## Runtime APIs

`qjs-ts` provides `URL`, `URLSearchParams`, UTF-8 `TextEncoder` and
`TextDecoder`, `atob`, `btoa`, `Blob`, `File`, timers, `queueMicrotask`,
`AbortController` and `AbortSignal`. These globals are also available to workers.

`Headers`, `Request` and `Response` support in-process applications such as
Hono's `app.request()`. The HTTP(S) client `fetch` supports cancellation,
concurrent requests and up to 20 redirects. Each transfer has a 30 second
timeout, a 128 KiB header limit and a 32 MiB limit per request or response
body. Bodies are buffered. Readers return a single chunk and `formData()`
accepts URL-encoded forms, returning `URLSearchParams`. Multipart forms,
streaming and an HTTP server are outside this scope.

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

The compatibility test compares TS namespaces and TSX against the latest
stable TypeScript compiler's `--noCheck` output running on stock QuickJS.
It also uses Python 3 to test HTTP on loopback. The benchmarks require
Python 3 and Bun. They check stdout on every run, rotate engine order and measure
from process start through exit. Use `--baseline PATH` to include an older
qjs-ts binary or `--json PATH` to save samples.

For the [Phosphor React](https://github.com/phosphor-icons/react/tree/81ac06f9bf4b4dedf9b8fead0a1ebd47c41d67ef)
SSR benchmark, prepare an empty directory once with Git and npm. The
runner first checks Zod's published ESM and TypeScript sources, then Hono
routing, cookies, CORS, request bodies and JSX on both engines. These checks
are outside the SSR timings. Versions are pinned in `run.py` for repeatability.

Bun loads the original React packages. In the disposable installation only,
a `quickjs` export points to the same React and React DOM versions bundled
as ESM because those packages ship CommonJS. Both engines run unmodified
Phosphor TSX and must match the reference output for 1,512 icons in six weights.

```sh
python3 benchmarks/typescript/run.py --prepare --phosphor ../phosphor-work
python3 benchmarks/typescript/run.py --phosphor ../phosphor-work --warmup 1 --runs 6
```
