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

## A small program

Save the following as `answer.ts`.

```ts
export const twice = (n: number): number => n * 2;
if (import.meta.main) console.log(twice(21));
```

Save this next to it as `view.tsx`.

```tsx
import { twice } from "./answer.ts";
const view = <strong>{twice(21)}</strong>;
console.log(view.type, view.props.children);
```

```sh
./qjs-ts answer.ts    # 42
./qjs-ts view.tsx     # strong 42
```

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

The supported scope is direct execution of TypeScript 6 source using the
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

## Validation

```sh
make test-typescript
make test-typescript-compat TSC=tsc
make bench-typescript BENCH_ARGS="--bun bun --cache --json results.json"
```

The first suite needs a POSIX shell and standard utilities. The second also
requires TypeScript 6 on PATH. It parses the TS and TSX fixtures with
`--noCheck` and compares the output of `compare.tsx` byte for byte with
`tsc` output executed by stock `qjs -m`. Benchmarking needs Python 3 and Bun.
See the [measurements and reproduction guide](../benchmarks/typescript/README.md).

For a complete React SSR example, the [Phosphor benchmark](../benchmarks/typescript/phosphor/README.md)
runs the original TSX source for all 1,512 icons and checks 9,072 SVGs
against Bun. It prepares React and React DOM as file-based ES modules for
QuickJS. The example requires Git and npm during setup.
