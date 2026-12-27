import { assert } from "../assert.js";
const { view } = await import("./view.tsx");
assert(import.meta.main);
console.log(view);
