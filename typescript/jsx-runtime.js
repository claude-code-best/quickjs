// A minimal automatic JSX runtime. Creating an element does not render it.
export const Fragment = Symbol.for("react.fragment");
const element = Symbol.for("react.transitional.element");

export function jsx(type, config, key) {
    const props = { ...config };
    if (props.key !== undefined)
        key = props.key;
    delete props.key;
    return {
        $$typeof: element, type,
        key: key === undefined ? null : String(key),
        props, _owner: null, _store: {}
    };
}

export { jsx as jsxs };

// The automatic transform falls back to createElement for a key after a spread.
export function createElement(type, config, ...children) {
    const result = jsx(type, config);
    if (children.length)
        result.props.children = children.length === 1 ? children[0] : children;
    return result;
}
