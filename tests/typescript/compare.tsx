/** @jsxRuntime classic */
/** @jsx h */
// Run this module directly and also after tsc 6 --noCheck compilation.
export {};
namespace Scale {
    export enum Factor { One = 1, Two = One << 1 }
}
class Box<T> {
    constructor(public readonly value: T) {}
}
const identity = <const T,>(x: T): T => x;
const input = identity({ n: 21 }) satisfies { readonly n: number };
const box = new Box(input);
let closed = false;
{
    using resource = { [Symbol.dispose]() { closed = true; } };
}
function h(tag: string, _: unknown, value: number) {
    return `<${tag}>${value}</${tag}>`;
}
const label = <b>{box.value.n * Scale.Factor.Two}</b>;
console.log(JSON.stringify([label, Scale.Factor[2], closed]));
