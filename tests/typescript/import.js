import { assert } from "../assert.js";
import { marker as alias } from "./import.js";
export const marker = {};
const { view } = await import("./view.tsx");
assert(import.meta.main);
assert(new Error().stack.includes("(" + scriptArgs[0] + ":"));
assert(alias === marker);
console.log(view);
