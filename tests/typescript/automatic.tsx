import { assert } from "../assert.js";

function Label({ n }: { n: number }) {
    return <b>{n}</b>;
}
const props = { key: "old", n: 42 };
const view = <><Label {...props} key={1} /><i>ok</i></>;
assert(view.type, Symbol.for("react.fragment"));
const [label, other] = view.props.children;
assert(label.type, Label);
assert(label.key, "1");
assert("key" in label.props, false);
assert(props.key, "old");
assert(label.type(label.props).props.children, 42);
assert(other.props.children, "ok");
console.log("automatic ok");
