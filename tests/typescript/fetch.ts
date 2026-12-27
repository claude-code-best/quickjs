import { assert, assertArrayEquals, assertThrows } from "../assert.js";

const base = scriptArgs[1];

async function rejects(promise: Promise<unknown>, reason?: unknown) {
    try {
        await promise;
    } catch (err) {
        assert(reason === undefined ? err instanceof TypeError : err === reason);
        return;
    }
    throw new Error("expected rejection");
}

assertThrows(TypeError, () => new Headers({ test: "a\r\nb" }));
assertThrows(TypeError, () => new Request(base, { body: "invalid" }));
assertThrows(TypeError, () => new Request(base, { signal: {} }));
assertThrows(TypeError, () => new Response("invalid", { status: 204 }));
// A successful request should not keep the CLI alive until this deadline.
const deadline = AbortSignal.timeout(30_000);
const [res, missing] = await Promise.all([fetch(base + "/redirect", { signal: deadline }), fetch(base)]);
assert(res.ok && res.redirected);
assert(res.url, base + "/hello");
assertArrayEquals(res.headers.getSetCookie(), ["a=1", "b=2"]);
assert((await res.clone().json()).value, 42);
assert(await res.text(), '{"value":42}');
assert(res.bodyUsed);
await rejects(res.text());
assert(missing.status, 404);
assert(!missing.ok);
assert((await fetch(base + "/redirect", { redirect: "manual" })).status, 302);
await rejects(fetch(base + "/redirect", { redirect: "error" }));
const cross = await fetch(base + "/other", { headers: { authorization: "test" } });
assert(cross.status, 204);
assert(cross.body, null);
assert((await fetch(base, { method: "HEAD" })).body, null);
await rejects(fetch("file:///invalid"));

const req = new Request(base, {
    method: "post", body: new Uint8Array([1, 0, 255, 2]).subarray(1, 3),
    headers: { "X-Test": "ok" }
});
const result = await fetch(req);
assert(req.bodyUsed);
assert(result.status, 201);
assert(result.headers.get("x-echo"), "ok");
assertArrayEquals([...await result.bytes()], [0, 255]);

const controller = new AbortController();
const pending = fetch(base, { signal: controller.signal });
controller.abort("stop");
await rejects(pending, "stop");
