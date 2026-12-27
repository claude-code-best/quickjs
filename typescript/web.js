// Web primitives for qjs-ts. Compiled to bytecode by the matching host qjsc.
import { encode, decode, urlOp } from "qjs:web";
import { setTimeout as schedule, clearTimeout as cancel, now } from "os";

const usv = value => ("" + value).toWellFormed();
const empty = new Uint8Array();

function view(input) {
    if (ArrayBuffer.isView(input))
        return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    if (input instanceof ArrayBuffer ||
        (typeof SharedArrayBuffer !== "undefined" && input instanceof SharedArrayBuffer))
        return new Uint8Array(input);
    throw new TypeError("Expected a buffer or buffer view");
}

class TextEncoder {
    get encoding() { return "utf-8"; }
    encode(input = "") { return encode(usv(input)); }
    encodeInto(input, dest) {
        if (!(dest instanceof Uint8Array)) throw new TypeError("Expected Uint8Array");
        const s = usv(input);
        let read = 0, written = 0;
        for (const c of s) {
            const n = c.codePointAt(0);
            const bytes = n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
            if (written + bytes > dest.length) break;
            read += c.length;
            written += bytes;
        }
        dest.set(encode(s.slice(0, read)));
        return { read, written };
    }
}

class TextDecoder {
    #tail = empty;
    #atStart = true;
    #fatal;
    #ignoreBOM;
    constructor(label = "utf-8", options = {}) {
        if (!/^(?:utf-?8|unicode-1-1-utf-8|unicode11utf8|unicode20utf8|x-unicode20utf8)$/i.test(usv(label).trim()))
            throw new RangeError("Only UTF-8 decoding is supported");
        this.#fatal = !!options?.fatal;
        this.#ignoreBOM = !!options?.ignoreBOM;
    }
    get encoding() { return "utf-8"; }
    get fatal() { return this.#fatal; }
    get ignoreBOM() { return this.#ignoreBOM; }
    decode(input = empty, options = {}) {
        const stream = !!options?.stream;
        let bytes = view(input);
        if (this.#tail.length) {
            const all = new Uint8Array(this.#tail.length + bytes.length);
            all.set(this.#tail);
            all.set(bytes, this.#tail.length);
            bytes = all;
        }
        const start = this.#atStart;
        this.#tail = empty;
        this.#atStart = true;
        const [text, pending] = decode(bytes, this.#fatal, stream);
        if (pending) this.#tail = bytes.slice(-pending);
        if (stream) this.#atStart = start && !text.length;
        return start && !this.#ignoreBOM && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    }
}

class DOMException extends Error {
    constructor(message = "", name = "Error") {
        super(message);
        this.name = "" + name;
    }
}

function btoa(input) {
    if (!arguments.length) throw new TypeError("Expected a string");
    const s = "" + input;
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c > 255) throw new DOMException("Invalid binary string", "InvalidCharacterError");
        bytes[i] = c;
    }
    return bytes.toBase64();
}

function atob(input) {
    if (!arguments.length) throw new TypeError("Expected a string");
    const s = ("" + input).replace(/[\t\n\f\r ]/g, "");
    let bytes;
    try { bytes = Uint8Array.fromBase64(s); }
    catch { throw new DOMException("Invalid base64", "InvalidCharacterError"); }
    let out = "";
    for (let i = 0; i < bytes.length; i += 4096)
        out += String.fromCharCode(...bytes.subarray(i, i + 4096));
    return out;
}

const parts = new WeakMap();
const pairs = new WeakMap();
let bindParams;
const parsePairs = s => urlOp(JSON.stringify(["params", s.replace(/^\?/, ""), null]));
const formEncode = s => encodeURIComponent(s).replace(/%20/g, "+")
    .replace(/[!'()~]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());

class URLSearchParams {
    #update;
    constructor(init = "") {
        const list = [];
        if (init !== null && (typeof init === "object" || typeof init === "function")) {
            for (const item of init[Symbol.iterator] ? init : Object.entries(init)) {
                if (typeof item !== "object" && typeof item !== "function")
                    throw new TypeError("Expected a name/value pair");
                const pair = [...item];
                if (pair.length !== 2) throw new TypeError("Expected a name/value pair");
                list.push(pair.map(usv));
            }
        } else {
            pairs.set(this, parsePairs(usv(init)));
            return;
        }
        pairs.set(this, list);
    }
    static {
        // URL.searchParams must retain its identity across URL assignments.
        bindParams = (params, update) => { params.#update = update; };
    }
    get size() { return pairs.get(this).length; }
    append(name, value) {
        if (arguments.length < 2) throw new TypeError("Missing append argument");
        pairs.get(this).push([usv(name), usv(value)]);
        this.#update?.();
    }
    set(name, value) {
        if (arguments.length < 2) throw new TypeError("Missing set argument");
        name = usv(name);
        value = usv(value);
        let seen = false;
        const list = pairs.get(this).filter(pair => {
            if (pair[0] !== name) return true;
            if (seen) return false;
            pair[1] = value;
            seen = true;
            return true;
        });
        if (!seen) list.push([name, value]);
        pairs.set(this, list);
        this.#update?.();
    }
    delete(name, value) {
        if (arguments.length < 1) throw new TypeError("Missing delete argument");
        name = usv(name);
        if (value !== undefined) value = usv(value);
        pairs.set(this, pairs.get(this).filter(([k, v]) =>
            k !== name || (value !== undefined && value !== v)));
        this.#update?.();
    }
    get(name) {
        if (arguments.length < 1) throw new TypeError("Missing get argument");
        name = usv(name);
        return pairs.get(this).find(([k]) => k === name)?.[1] ?? null;
    }
    getAll(name) {
        if (arguments.length < 1) throw new TypeError("Missing getAll argument");
        name = usv(name);
        return pairs.get(this).filter(([k]) => k === name).map(pair => pair[1]);
    }
    has(name, value) {
        if (arguments.length < 1) throw new TypeError("Missing has argument");
        name = usv(name);
        if (value !== undefined) value = usv(value);
        return pairs.get(this).some(([k, v]) => k === name && (value === undefined || v === value));
    }
    sort() {
        pairs.get(this).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
        this.#update?.();
    }
    *entries() {
        for (let i = 0; i < this.size; i++) yield pairs.get(this)[i].slice();
    }
    *keys() { for (const [k] of this) yield k; }
    *values() { for (const [, v] of this) yield v; }
    [Symbol.iterator]() { return this.entries(); }
    forEach(fn, self) {
        if (typeof fn !== "function") throw new TypeError("Expected a callback");
        for (const [k, v] of this) fn.call(self, v, k, this);
    }
    toString() {
        return pairs.get(this).map(([k, v]) => formEncode(k) + "=" + formEncode(v)).join("&");
    }
}

function parseURL(input, base) {
    return urlOp(JSON.stringify(["parse", usv(input), base === undefined ? null : usv(base)]));
}

class URL {
    #params;
    constructor(input, base) {
        parts.set(this, parseURL(input, base));
    }
    static parse(input, base) {
        if (!arguments.length) throw new TypeError("Missing URL");
        input = usv(input);
        if (base !== undefined) base = usv(base);
        try { return new URL(input, base); } catch { return null; }
    }
    static canParse(...args) { return URL.parse(...args) !== null; }
    get origin() { return parts.get(this).origin; }
    get searchParams() {
        if (!this.#params) {
            this.#params = new URLSearchParams(this.search);
            bindParams(this.#params, () => {
                parts.set(this, urlOp(JSON.stringify(["search", this.href, String(this.#params)])));
            });
        }
        return this.#params;
    }
    toString() { return this.href; }
    toJSON() { return this.href; }
    static {
        for (const key of ["href", "protocol", "username", "password", "host", "hostname",
                           "port", "pathname", "search", "hash"]) {
            Object.defineProperty(this.prototype, key, {
                enumerable: true, configurable: true,
                get() { return parts.get(this)[key]; },
                set(value) {
                    const next = key === "href" ? parseURL(value) :
                        urlOp(JSON.stringify([key, this.href, usv(value)]));
                    parts.set(this, next);
                    if (this.#params && (key === "href" || key === "search"))
                        pairs.set(this.#params, parsePairs(next.search));
                }
            });
        }
    }
}

function install(globals) {
    for (const [name, value] of Object.entries(globals)) {
        if (value.prototype && /^[A-Z]/.test(name))
            Object.defineProperty(value.prototype, Symbol.toStringTag, { value: name, configurable: true });
        Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
    }
}

install({ URL, URLSearchParams, TextEncoder, TextDecoder, DOMException, atob, btoa });

// Immutable byte storage. Never share a caller's mutable buffer.
class Blob {
    #bytes;
    #type;
    constructor(parts = [], options = {}) {
        if (parts !== Object(parts)) throw new TypeError("Expected an iterable of Blob parts");
        const chunks = [];
        let size = 0;
        for (const part of parts) {
            const bytes = part instanceof Blob ? part.#bytes :
                (ArrayBuffer.isView(part) || part instanceof ArrayBuffer) ? view(part) :
                encode(usv(part));
            chunks.push(bytes);
            size += bytes.length;
        }
        this.#bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
            this.#bytes.set(chunk, offset);
            offset += chunk.length;
        }
        const type = usv(options?.type ?? "");
        this.#type = /[^\x20-\x7e]/.test(type) ? "" : type.toLowerCase();
    }
    get size() { return this.#bytes.length; }
    get type() { return this.#type; }
    async bytes() { return this.#bytes.slice(); }
    async arrayBuffer() { return this.#bytes.slice().buffer; }
    async text() { return new TextDecoder().decode(this.#bytes); }
    slice(start, end, type) { return new Blob([this.#bytes.subarray(start, end)], { type }); }
}

class File extends Blob {
    #name;
    #lastModified;
    constructor(parts, name, options = {}) {
        if (arguments.length < 2) throw new TypeError("Expected file parts and name");
        super(parts, options);
        this.#name = usv(name);
        this.#lastModified = options?.lastModified === undefined ? Date.now() :
            Math.trunc(Number(options.lastModified)) || 0;
    }
    get name() { return this.#name; }
    get lastModified() { return this.#lastModified; }
}

install({ Blob, File });

const timers = new Map();
function timer(repeat, callback, delay, args) {
    if (typeof callback !== "function") throw new TypeError("Expected a callback");
    delay = +delay;
    if (!(delay > 0 && delay <= 0x7fffffff)) delay = 0;
    function run() {
        if (!repeat) timers.delete(id);
        try { callback(...args); }
        catch (err) { timers.delete(id); throw err; }
        // Keep a stable handle across ticks. The callback can clear itself.
        if (repeat && timers.has(id)) timers.set(id, schedule(run, delay));
    }
    const id = schedule(run, delay);
    timers.set(id, id);
    return id;
}
function setTimeout(callback, delay = 0, ...args) { return timer(false, callback, delay, args); }
function setInterval(callback, delay = 0, ...args) { return timer(true, callback, delay, args); }
function clearTimeout(id) {
    id = +id;
    if (timers.has(id)) {
        cancel(timers.get(id));
        timers.delete(id);
    }
}
function queueMicrotask(callback) {
    if (typeof callback !== "function") throw new TypeError("Expected a callback");
    Promise.resolve().then(() => callback()).catch(err => schedule(() => { throw err; }, 0));
}
install({ setTimeout, setInterval, clearTimeout, clearInterval: clearTimeout, queueMicrotask });

const abort = Symbol();
class AbortSignal {
    #listeners = new Set();
    #reason;
    #onabort = null;
    #deadline;
    #timer;
    constructor(key) {
        if (key !== abort) throw new TypeError("Illegal constructor");
    }
    // fetch polls throwIfAborted. Only schedule a separate event when a
    // listener needs it, so completed requests don't keep the CLI alive.
    #watch() {
        if (this.#deadline === undefined) return;
        if (this.#listeners.size || this.#onabort) {
            this.#timer ??= schedule(() => this.#expire(), Math.ceil(this.#deadline - now()));
        } else if (this.#timer !== undefined) {
            cancel(this.#timer);
            this.#timer = undefined;
        }
    }
    #expire() { this[abort](new DOMException("Timed out", "TimeoutError")); }
    get onabort() { return this.#onabort; }
    set onabort(fn) { this.#onabort = fn; this.#watch(); }
    get aborted() { return this.reason !== undefined; }
    get reason() {
        if (this.#deadline !== undefined && this.#timer === undefined && now() >= this.#deadline)
            this.#expire();
        return this.#reason;
    }
    throwIfAborted() { if (this.aborted) throw this.#reason; }
    addEventListener(type, fn) {
        if (type === "abort" && fn != null && this.#reason === undefined) {
            this.#listeners.add(fn);
            this.#watch();
        }
    }
    removeEventListener(type, fn) {
        if (type === "abort" && this.#listeners.delete(fn)) this.#watch();
    }
    [abort](reason = new DOMException("The operation was aborted", "AbortError")) {
        if (this.#reason !== undefined) return;
        this.#deadline = undefined;
        this.#reason = reason;
        const event = { type: "abort", target: this, currentTarget: this };
        if (this.onabort) this.#listeners.add(this.onabort);
        for (const fn of this.#listeners) {
            try {
                if (typeof fn === "function") fn.call(this, event);
                else fn.handleEvent(event);
            } catch (err) {
                schedule(() => { throw err; }, 0);
            }
        }
        this.#listeners.clear();
    }
    static abort(reason) {
        const signal = new AbortSignal(abort);
        signal[abort](reason);
        return signal;
    }
    static timeout(ms) {
        if (!(ms >= 0 && ms <= 0x7fffffff)) throw new RangeError("Invalid timeout");
        const signal = new AbortSignal(abort);
        signal.#deadline = now() + Math.trunc(ms);
        return signal;
    }
}

class AbortController {
    #signal = new AbortSignal(abort);
    get signal() { return this.#signal; }
    abort(reason) { this.#signal[abort](reason); }
}
install({ AbortSignal, AbortController });
