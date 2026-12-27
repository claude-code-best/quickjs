// Production element shape for the embedded automatic JSX runtime.
export const Fragment = Symbol.for("react.fragment");
const element = Symbol.for("react.transitional.element");

function makeElement(type, key, props) {
    return { $$typeof: element, type, key, ref: props.ref ?? null, props };
}

export function jsx(type, config, key) {
    // Concatenation uses ToString, which rejects Symbol keys.
    const explicit = key === undefined ? null : "" + key;
    const props = { ...config };
    const resolved = props.key === undefined ? explicit : "" + props.key;
    delete props.key;
    return makeElement(type, resolved, props);
}

export { jsx as jsxs };

// A key after a spread selects createElement. This path also applies
// defaultProps, whereas the automatic jsx/jsxs calls keep the given props.
export function createElement(type, config, ...children) {
    const props = { ...config };
    const key = props.key === undefined ? null : "" + props.key;
    delete props.key;
    delete props.__self;
    delete props.__source;
    if (children.length)
        props.children = children.length === 1 ? children[0] : children;
    const defaults = type?.defaultProps;
    if (defaults) {
        for (const name in defaults) {
            if (props[name] === undefined)
                props[name] = defaults[name];
        }
    }
    return makeElement(type, key, props);
}
