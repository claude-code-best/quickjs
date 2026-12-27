import { assert, assertThrows } from "../assert.js";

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
const ref = { current: null };
const linked = <input ref={ref} />;
assert(linked.ref === ref && linked.props.ref === ref);
assert(other.ref, null);
assertThrows(TypeError, () => <b key={Symbol("bad")} />);
Label.defaultProps = { n: 21 };
const attrs = { key: "from spread" };
const fallback = <Label {...attrs} key={2} />;
assert(fallback.key, "2");
assert(fallback.props.n, 21);
assert((<Label key={2} {...attrs} />).key, "from spread");
assert((<Label n={0} {...attrs} key={2} />).props.n, 0);
assert((<Label />).props.n, undefined);
console.log("automatic ok");
