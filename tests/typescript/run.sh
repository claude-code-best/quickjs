#!/bin/sh
set -eu
qjs=${1:-./qjs-ts}
dir=$(dirname "$0")
tmp=$(mktemp -d "${TMPDIR:-/tmp}/qjs-ts.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT

check() {
    expected=$1
    shift
    actual=$("$qjs" "$@")
    if [ "$actual" != "$expected" ]; then
        echo "$1: expected '$expected', got '$actual'" >&2
        exit 1
    fi
}

check_error() {
    status=0
    "$qjs" "$1" >"$tmp/out" 2>"$tmp/err" || status=$?
    if [ "$status" -eq 0 ] || [ "$status" -gt 127 ] ||
       ! grep -Fq "$2" "$tmp/err" || [ -s "$tmp/out" ]; then
        echo "$1: expected failure naming $2" >&2
        cat "$tmp/out" "$tmp/err" >&2
        exit 1
    fi
}

sh "$dir/packages.sh" "$qjs"

check 'ts ok' "$dir/main.ts" 'two words' --flag
check 'tsx ok' "$dir/view.tsx"
check '<b>42</b> & <i>ok</i>' "$dir/import.js"

# A file with no imports or exports still needs module semantics.
echo 'const n: number = await Promise.resolve(42); console.log(n)' >"$tmp/plain file.ts"
check 42 "$tmp/plain file.ts"

echo 'console.log("unexpected"); const bad: number = ;' >"$tmp/bad.ts"
echo 'const el = <a></b>;' >"$tmp/bad.tsx"
echo 'import "./bad.tsx";' >"$tmp/entry.ts"
echo 'throw new Error("failed");' >"$tmp/throw.ts"
check_error "$tmp/bad.ts" bad.ts
check_error "$tmp/entry.ts" bad.tsx
check_error "$tmp/throw.ts" throw.ts

check 'namespace ok' "$dir/namespace.ts"
check 'web ok' "$dir/web.ts"
check 'automatic ok' "$dir/automatic.tsx"
check '["<b>42</b>","Two",true]' "$dir/compare.tsx"

echo 'export const name: string = "dotted";' >"$tmp/file.test.ts"
echo 'import {name} from "./file.test"; console.log(name);' >"$tmp/dotted.ts"
check dotted "$tmp/dotted.ts"

mkdir "$tmp/lib"
echo 'export const n: number = 42;' >"$tmp/lib/index.mts"
echo 'export const n: number = -1;' >"$tmp/local.ts"
echo 'export const n = 0;' >"$tmp/local.js"
cat >"$tmp/imports.mts" <<'JS'
import * as lib from "./lib";
import * as alias from "./lib/index.mjs";
import { n } from "./local.js";
import text from "./lib/index.mts" with { type: "text" };
console.log(lib === alias, lib.n + n, text.includes(": number"));
JS
check 'true 42 true' "$tmp/imports.mts"

echo 'import { get } from "./helper"; export function answer() { return 42; } console.log(get());' >"$tmp/main.ts"
echo 'import { answer } from "./main.js"; export const get = () => answer();' >"$tmp/helper.ts"
check 42 "$tmp/main.ts"

echo 'declare const n: number;' >"$tmp/test.d.ts"
check_error "$tmp/test.d.ts" test.d.ts
printf '\377' >"$tmp/utf.ts"
check_error "$tmp/utf.ts" 'UTF-8'
echo 'import "./absent.ts";' >"$tmp/missing.ts"
check_error "$tmp/missing.ts" absent.ts

# Only opt-in runs populate the private cache. Exercise a cache hit, a
# same-length edit, a corrupted entry, and a failing compilation.
mkdir -m 700 "$tmp/cache"
pad() { printf '// %05000d\n' 0; }
{ pad; echo 'const n: number = 41; console.log(n);'; } >"$tmp/cached.ts"
check 41 --ts-cache "$tmp/cache" "$tmp/cached.ts"
set -- "$tmp/cache"/*.qjs-ts
test "$#" -eq 1
test -s "$1"
check 41 --ts-cache "$tmp/cache" "$tmp/cached.ts"
{ pad; echo 'const n: number = 42; console.log(n);'; } >"$tmp/cached.ts"
check 42 --ts-cache "$tmp/cache" "$tmp/cached.ts"
printf 'console.log("bad cache");\n%032d' 0 >"$1"
check 42 --ts-cache "$tmp/cache" "$tmp/cached.ts"
{ pad; echo 'const n: number = ;'; } >"$tmp/cached.ts"
if "$qjs" --ts-cache "$tmp/cache" "$tmp/cached.ts" >"$tmp/out" 2>"$tmp/err"; then
    echo "expected syntax error after source edit" >&2
    exit 1
fi
test ! -s "$tmp/out"
grep -Fq 'cached.ts:2:' "$tmp/err"
chmod 755 "$tmp/cache"
if "$qjs" --ts-cache "$tmp/cache" "$dir/automatic.tsx" >"$tmp/out" 2>"$tmp/err"; then
    echo "unexpectedly accepted a shared cache directory" >&2
    exit 1
fi
grep -Fq '0700' "$tmp/err"

# A namespace may see a still-linking owner through export *, even in a
# diamond. Keep live bindings, ambiguous omissions and explicit overrides.
cat >"$tmp/owner.ts" <<'JS'
import * as ns from "./barrel.ts";
export default 10;
export let value: number = 40;
export const conflict = 1, shadow = 2;
export function read() { return ns.value; }
export function bump() { value++; }
JS
cat >"$tmp/other.ts" <<'JS'
export * from "./owner.ts";
export const conflict = 3, shadow = 4;
JS
cat >"$tmp/barrel.ts" <<'JS'
export * from "./owner.ts";
export * from "./other.ts";
export const shadow = 5;
export { value as alias } from "./owner.ts";
export * as nested from "./owner.ts";
JS
cat >"$tmp/namespace.ts" <<'JS'
import * as ns from "./barrel.ts";
const before = ns.read();
ns.bump();
console.log(before, ns.read(), ns.value, ns.alias, ns.nested.value, ns.shadow,
            "default" in ns, "conflict" in ns);
JS
check '40 41 41 41 41 5 false false' "$tmp/namespace.ts"

# Optional reference compiler. No tsc or JS host is needed by the runtime.
if [ -n "${TSC:-}" ]; then
    "$TSC" --version
    "$TSC" --ignoreConfig --noCheck --noEmit --module esnext --target esnext --jsx react \
        --allowImportingTsExtensions "$dir"/*.ts "$dir"/*.tsx
    "$TSC" --ignoreConfig --noCheck --target esnext --module esnext --jsx react \
        --outDir "$tmp/ref" "$dir/compare.tsx" "$dir/namespace.ts"
    cp "$dir/../assert.js" "$tmp/assert.js"
    for file in compare.tsx namespace.ts; do
        "$qjs" "$dir/$file" >"$tmp/direct"
        ./qjs -m "$tmp/ref/${file%.*}.js" >"$tmp/reference"
        cmp "$tmp/reference" "$tmp/direct"
    done
fi
