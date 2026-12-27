#!/bin/sh
# Exercise installed package lookup without network access or a package manager.
set -eu
qjs=${1:-./qjs-ts}
root=$(mktemp -d "${TMPDIR:-/tmp}/qjs-pkg.XXXXXXXX")
trap 'rm -rf "$root"' EXIT

modules="$root/node_modules"
pkg="$modules/@scope/pkg"
mkdir -p "$root/src" "$pkg/lib" "$pkg/node_modules/dep" "$modules/dep" "$modules/legacy"
cat >"$pkg/package.json" <<'JSON'
{
  "name": "@scope/pkg",
  "exports": {
    ".": { "require": "./bad.cjs", "import": "./index.ts", "default": "./bad.js" },
    "./lib/*": "./lib/*.tsx",
    "./runtime": { "quickjs": "./runtime.mjs", "default": "./bad.js" },
    "./source": "./lib/source.js",
    "./module": "./lib/module.mjs",
    "./both": "./lib/both.js",
    "./internal": null,
    "./escape": "../outside.js"
  },
  "imports": { "#dep": "dep" }
}
JSON
echo 'export { n } from "#dep"' >"$pkg/index.ts"
echo 'export const n: number = 40' >"$pkg/node_modules/dep/index.ts"
echo 'export const n = 1' >"$modules/dep/index.js"
echo 'export default 2' >"$pkg/runtime.mjs"
echo 'export default <b>ok</b>' >"$pkg/lib/view.tsx"
echo 'export default 1' >"$pkg/lib/source.ts"
echo 'export default 2' >"$pkg/lib/module.mts"
echo 'export default 3' >"$pkg/lib/both.js"
echo 'export default 0' >"$pkg/lib/both.ts"
echo 'export default 0' >"$pkg/internal.js"
echo 'export default 0' >"$pkg/hidden.ts"
echo 'export default 0' >"$modules/@scope/outside.js"
echo '{"module":"./esm.js","main":"./bad.cjs"}' >"$modules/legacy/package.json"
echo 'export default 3' >"$modules/legacy/esm.js"

cat >"$root/src/main.ts" <<'TS'
import * as pkg from "@scope/pkg";
import view from "@scope/pkg/lib/view";
import runtime from "@scope/pkg/runtime";
import source from "@scope/pkg/source";
import module from "@scope/pkg/module";
import both from "@scope/pkg/both";
import legacy from "legacy";
if (source !== 1 || module !== 2 || both !== 3) throw Error("extension fallback");
import { n } from "dep";
const same = await import("../node_modules/@scope/pkg/index.ts");
console.log(pkg === same, pkg.n + runtime, view.props.children, legacy, n);
for (const name of ["internal", "hidden.ts", "escape", "lib/../hidden.ts"]) {
    try {
        await import("@scope/pkg/" + name);
        throw Error("unexpected package access: " + name);
    } catch (err) {
        if (!(err instanceof ReferenceError)) throw err;
    }
}
TS
actual=$("$qjs" "$root/src/main.ts")
test "$actual" = 'true 42 ok 3 1' || { echo "unexpected package output: $actual" >&2; exit 1; }
