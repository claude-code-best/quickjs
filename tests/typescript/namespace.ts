import { assert } from "../assert.js";

const value = 100;
namespace Counter {
    export let value = 40;
    export function add() { value++; }
    export function read(Counter: unknown) { return { value }; }
    export function shadow(value: number) { return ++value; }
}
namespace Counter {
    export function update() { add(); value += 1; }
    export function reset(obj: { value?: number }) { ({ value = 7 } = obj); }
}

Counter.update();
assert(Counter.value, 42);
Counter.value = 12;
assert(Counter.read(null).value, 12);
assert(Counter.shadow(8), 9);
assert(Counter.value, 12);
Counter.reset({});
assert(Counter.value, 7);
assert(value, 100);

namespace Outer.Inner {
    export enum Step { One = 1 }
    export let n = 41;
}
namespace Outer {
    export namespace Inner {
        export function next() { return n += Step.One; }
    }
}
assert(Outer.Inner.next(), 42);
assert(Outer.Inner.n, 42);
const Name = "outer";
namespace Types { export namespace Name { export type T = number; } }
namespace Types { export function read() { return Name; } }
assert(Types.read(), "outer");
console.log("namespace ok");
