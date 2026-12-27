// Buffered Fetch APIs for qjs-ts. The transport never runs JavaScript from
// another thread. sleepAsync yields to timers, workers and other requests.
import { start, poll, close } from "qjs:transport";
import { sleepAsync } from "os";

const token = /^[!#$%&'*+.^_\x60|~0-9a-zA-Z-]+$/;
function headerName(name) {
    name = String(name);
    if (!token.test(name)) throw new TypeError("Invalid header name");
    return name.toLowerCase();
}

function headerValue(value) {
    value = String(value).replace(/^[\t \r\n]+|[\t \r\n]+$/g, "");
    if (/[^\t\x20-\x7e\x80-\xff]/.test(value)) throw new TypeError("Invalid header value");
    return value;
}

class Headers {
    #fields = new Map();
    constructor(init = {}) {
        if (init === null || typeof init !== "object") throw new TypeError("Invalid headers");
        const pairs = init[Symbol.iterator] ? init : Object.entries(init);
        for (const pair of pairs) {
            if (typeof pair !== "object") throw new TypeError("Invalid header pair");
            const items = [...pair];
            if (items.length !== 2) throw new TypeError("Invalid header pair");
            this.append(...items);
        }
    }
    append(name, value) {
        const key = headerName(name);
        const entries = this.#fields.get(key) ?? [];
        entries.push(headerValue(value));
        this.#fields.set(key, entries);
    }
    set(name, value) { this.#fields.set(headerName(name), [headerValue(value)]); }
    get(name) { return this.#fields.get(headerName(name))?.join(", ") ?? null; }
    getSetCookie() { return this.#fields.get("set-cookie")?.slice() ?? []; }
    has(name) { return this.#fields.has(headerName(name)); }
    delete(name) { this.#fields.delete(headerName(name)); }
    *entries() {
        for (const key of [...this.#fields.keys()].sort()) {
            if (key === "set-cookie") {
                for (const value of this.getSetCookie()) yield [key, value];
            } else if (this.#fields.has(key)) {
                yield [key, this.get(key)];
            }
        }
    }
    [Symbol.iterator]() { return this.entries(); }
    *keys() { for (const [key] of this) yield key; }
    *values() { for (const [, value] of this) yield value; }
    forEach(fn, receiver) { for (const [k, v] of this) fn.call(receiver, v, k, this); }
}

// A single buffered chunk, with independent read state for each clone.
class BufferedBody {
    #data;
    #used = false;
    #locked = false;
    get used() { return this.#used; }
    get locked() { return this.#locked; }
    constructor(body, headers) {
        let type;
        if (body instanceof BufferedBody) {
            if (body.used || body.locked) throw new TypeError("Body already used");
            this.#data = body.#data;
        } else if (body instanceof Blob) {
            this.#data = body;
            type = body.type;
        } else if (body instanceof ArrayBuffer) {
            this.#data = body.slice(0);
        } else if (ArrayBuffer.isView(body)) {
            this.#data = new Uint8Array(body.buffer, body.byteOffset, body.byteLength).slice().buffer;
        } else {
            type = body instanceof URLSearchParams
                ? "application/x-www-form-urlencoded;charset=UTF-8" : "text/plain;charset=UTF-8";
            this.#data = new TextEncoder().encode(String(body)).buffer;
        }
        if (type && !headers.has("content-type")) headers.set("content-type", type);
    }
    #take() {
        this.#used = true;
        return this.#data instanceof Blob ? this.#data.arrayBuffer() : this.#data.slice(0);
    }
    async consume() {
        if (this.used || this.locked) throw new TypeError("Body already used");
        return this.#take();
    }
    async cancel() {
        if (this.locked) throw new TypeError("Body locked");
        this.#used = true;
    }
    getReader() {
        if (this.locked) throw new TypeError("Body locked");
        this.#locked = true;
        let released = false;
        return {
            read: async () => {
                if (released) throw new TypeError("Reader released");
                if (this.used) return { done: true };
                return { value: new Uint8Array(await this.#take()), done: false };
            },
            cancel: async () => {
                if (released) throw new TypeError("Reader released");
                this.#used = true;
            },
            releaseLock: () => { if (!released) this.#locked = false; released = true; }
        };
    }
}

class Body {
    constructor(body, headers) {
        this.headers = new Headers(headers);
        this.body = body == null ? null : new BufferedBody(body, this.headers);
    }
    get bodyUsed() { return this.body?.used ?? false; }
    async arrayBuffer() { return this.body ? this.body.consume() : new ArrayBuffer(0); }
    async bytes() { return new Uint8Array(await this.arrayBuffer()); }
    async text() { return new TextDecoder().decode(await this.bytes()); }
    async json() { return JSON.parse(await this.text()); }
    async blob() { return new Blob([await this.bytes()], { type: this.headers.get("content-type") ?? "" }); }
    async formData() {
        if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(this.headers.get("content-type")))
            throw new TypeError("Only URL-encoded forms are supported");
        return new URLSearchParams(await this.text());
    }
}

class Request extends Body {
    constructor(input, init = {}) {
        const src = input instanceof Request ? input : null;
        const url = new URL(src?.url ?? input);
        if (url.username || url.password) throw new TypeError("Request URL includes credentials");
        let method = String(init.method ?? src?.method ?? "GET");
        if (!token.test(method) || /^(CONNECT|TRACE|TRACK)$/i.test(method))
            throw new TypeError("Invalid request method");
        if (/^(GET|HEAD|POST|PUT|DELETE|OPTIONS)$/i.test(method)) method = method.toUpperCase();
        const body = init.body ?? src?.body;
        if (body != null && (method === "HEAD" || method === "GET"))
            throw new TypeError("GET/HEAD cannot have a request body");
        super(body, init.headers ?? src?.headers);
        this.method = method;
        this.url = url.href;
        this.redirect = init.redirect ?? src?.redirect ?? "follow";
        if (!["follow", "manual", "error"].includes(this.redirect))
            throw new TypeError("Invalid redirect mode");
        this.signal = init.signal ?? src?.signal ?? new AbortController().signal;
        if (!(this.signal instanceof AbortSignal)) throw new TypeError("Invalid signal");
        if (src?.body && init.body == null) src.body.cancel();
    }
    clone() { return new Request(this, { body: this.body }); }
}

const redirectCodes = [301, 302, 303, 307, 308];
const nullBodyCodes = [204, 205, 304];
class Response extends Body {
    constructor(body = null, init = {}) {
        const status = Number(init.status ?? 200);
        if (!Number.isInteger(status) || status < 200 || status > 599)
            throw new RangeError("Invalid response status");
        if (body != null && nullBodyCodes.includes(status))
            throw new TypeError("Status forbids a body");
        super(body, init.headers);
        this.status = status;
        this.statusText = String(init.statusText ?? "");
        if (/[^\t\x20-\x7e\x80-\xff]/.test(this.statusText)) throw new TypeError("Invalid status text");
        this.url = "";
        this.redirected = false;
        this.type = "default";
    }
    get ok() { return this.status >= 200 && this.status < 300; }
    clone() {
        if (this.type === "error") return Response.error();
        return Object.assign(new Response(this.body, this),
                             { url: this.url, type: this.type, redirected: this.redirected });
    }
    static json(value, init = {}) {
        const data = JSON.stringify(value);
        if (data === undefined) throw new TypeError("Not JSON serializable");
        const headers = new Headers(init.headers);
        if (!headers.has("content-type")) headers.set("content-type", "application/json");
        return new Response(data, { ...init, headers });
    }
    static redirect(url, status = 302) {
        if (!redirectCodes.includes(status)) throw new RangeError("Invalid redirect status");
        return new Response(null, { status, headers: { location: new URL(url).href } });
    }
    static error() { return Object.assign(new Response(), { status: 0, type: "error" }); }
}

async function exchange(url, method, headers, body, signal) {
    // Let libcurl frame the request, including binary and empty bodies.
    const fields = ["expect:"];
    if (!headers.has("content-type")) fields.push("content-type:");
    for (const [name, value] of headers) {
        if (!["host", "content-length", "transfer-encoding", "expect"].includes(name))
            fields.push(value ? name + ": " + value : name + ";");
    }
    signal.throwIfAborted();
    const transfer = start(url.href, method, body, ...fields);
    try {
        for (;;) {
            signal.throwIfAborted();
            const result = poll(transfer);
            if (result) return result;
            await sleepAsync(5);
        }
    } finally {
        close(transfer);
    }
}

async function fetch(input, init) {
    const req = new Request(input, init);
    const { headers, signal } = req;
    let method = req.method;
    let url = new URL(req.url);
    let body = req.body ? await req.arrayBuffer() : null;
    for (let hops = 0; ; hops++) {
        if (url.username || url.password || !["http:", "https:"].includes(url.protocol))
            throw new TypeError("Expected an HTTP(S) URL without credentials");
        url.hash = "";
        const raw = await exchange(url, method, headers, body, signal);
        const lines = raw.headers.trimEnd().split(/\r?\n/);
        const [, code, statusText] = /^HTTP\/\S+ (\d+)(?: (.*))?$/.exec(lines.shift()) ?? [];
        const status = Number(code);
        const fields = new Headers();
        for (const line of lines) {
            const i = line.indexOf(":");
            if (i > 0) fields.append(line.slice(0, i), line.slice(i + 1));
        }
        if (redirectCodes.includes(status) && req.redirect === "error")
            throw new TypeError("HTTP redirect refused");
        if (!redirectCodes.includes(status) || !fields.has("location") || req.redirect === "manual") {
            const data = method === "HEAD" || nullBodyCodes.includes(status) ? null : raw.body;
            const res = new Response(data, { status, statusText, headers: fields });
            return Object.assign(res, { url: url.href, redirected: hops > 0, type: "basic" });
        }
        if (hops >= 20) throw new TypeError("Too many HTTP redirects");
        const target = new URL(fields.get("location"), url);
        if (target.origin !== url.origin) {
            for (const name of ["authorization", "proxy-authorization", "cookie"]) headers.delete(name);
        }
        if ((status === 303 && method !== "HEAD") ||
            ((status === 301 || status === 302) && method === "POST")) {
            method = "GET";
            body = null;
            for (const name of ["content-encoding", "content-language", "content-location", "content-type"])
                headers.delete(name);
        }
        url = target;
    }
}

for (const item of [Headers, Request, Response, fetch]) {
    if (item !== fetch) Object.defineProperty(item.prototype, Symbol.toStringTag, { value: item.name });
    Object.defineProperty(globalThis, item.name, { value: item, writable: true, configurable: true });
}
