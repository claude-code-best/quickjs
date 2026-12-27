#!/usr/bin/env qjs-ts
import { assert, assertArrayEquals } from "../assert.js";
import type { Missing } from "./does-not-exist.ts";
import { Box, Status, type Item } from "./model.ts";
import { render } from "./bridge.js";

assert(import.meta.main, true);
assert(import.meta.url.endsWith("/main.ts"));
assert(scriptArgs[0].endsWith("main.ts"));
assertArrayEquals(scriptArgs.slice(1), ["two words", "--flag"]);

// Type errors must not prevent execution, even with a missing type-only import.
const unchecked: number = "ok";
const item = { label: unchecked } satisfies Item;
const value = new Box<Missing>(item).value!;
assert(Status[Status.Ready], "Ready");
assert(render(value), "ok:42");

// Resolving an extensionless specifier must reuse the same module instance.
const model = await import("./model");
assert(model.Box === Box);
assert(model.isMain, false);
assert(model.url.endsWith("/model.ts"));
console.log("ts ok");
