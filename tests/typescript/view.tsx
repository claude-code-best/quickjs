/** @jsxRuntime classic */
/** @jsx h */
/** @jsxFrag Fragment */
import { assert } from "../assert.js";
import { Status } from "./model";

const Fragment = "";
const id = <T,>(x: T): T => x;
function h(tag: string | Function, props: any, ...children: string[]): string {
    if (typeof tag === "function")
        return tag(props);
    const text = children.join("");
    return tag ? `<${tag}>${text}</${tag}>` : text;
}
function Label<T>({ value }: { value: T }) {
    return <b>{id(value)}</b>;
}

export const view = <><Label<number> value={Status.Ready} /> &amp; <i>ok</i></>;
assert(view, "<b>42</b> & <i>ok</i>");
if (import.meta.main)
    console.log("tsx ok");
