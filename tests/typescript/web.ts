import { assert, assertArrayEquals, assertThrows } from "../assert.js";

const url = new URL("../你好?tag=a+b&tag=c#frag", "https://EXAMPLE.org:443/app/");
assert(url.origin, "https://example.org");
assert(url.pathname, "/%E4%BD%A0%E5%A5%BD");
assert(url.hash, "#frag");
const query = url.searchParams;
assertArrayEquals(query.getAll("tag"), ["a b", "c"]);
query.set("tag", "x + y");
assert(url.search, "?tag=x+%2B+y");
url.search = "b=2&a=1&b=3";
assert(query === url.searchParams);
query.sort();
query.delete("b", "2");
assert(url.search, "?a=1&b=3");
url.hostname = "[2001:db8::1]";
assert(url.host, "[2001:db8::1]");
url.href = "https://bücher.example/";
assert(url.host, "xn--bcher-kva.example");
assert(query.size, 0);
assert(URL.canParse("/relative", url));
assert(URL.parse("bad"), null);
assertThrows(TypeError, () => URL.canParse(Symbol()));
assertThrows(TypeError, () => query.append("missing"));
assertThrows(TypeError, () => new URLSearchParams(["ab"]));
assertThrows(TypeError, () => new URL("http://[invalid]"));
assert(new URLSearchParams("?bad=%FF").get("bad"), "\ufffd");

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const dest = new Uint8Array(5);
const { read, written } = encoder.encodeInto("a🌍b", dest);
assert(read, 3);
assert(written, 5);
assert(decoder.decode(dest.subarray(0, 3), { stream: true }), "a");
assert(decoder.decode(new DataView(dest.buffer, 3)), "🌍");
assert(decoder.decode(encoder.encode("\ud800中\0")), "\ufffd中\0");
assert(decoder.decode(new Uint8Array([239,187,191,65])), "A");
assert(decoder.decode(), "");
assertThrows(TypeError, () => new TextDecoder("utf-8", {fatal:true}).decode(new Uint8Array([255])));
assert(atob(" Zm9v\n"), "foo");
assert(atob(btoa("\0\xff")), "\0\xff");
assertThrows(DOMException, () => btoa("中"));
assertThrows(DOMException, () => atob("!"));
assertThrows(TypeError, () => new Blob("abc"));
assert(new File([], "empty", null).size, 0);
const file = new File(["a", dest.subarray(1)], "hi.txt", { type: "TEXT/PLAIN", lastModified: 0 });
dest.fill(0);
assert(file instanceof Blob);
assert(file.name, "hi.txt");
assert(file.type, "text/plain");
assert(file.lastModified, 0);
assert(await file.slice(1).text(), "🌍");

const order: string[] = [];
await new Promise<void>(resolve => {
    clearInterval(setTimeout(() => order.push("cancelled")));
    const handle = setInterval((value: string) => {
        order.push(value);
        if (order.length === 3) {
            clearTimeout(handle);
            resolve();
        }
    }, 1, "tick");
    queueMicrotask(() => order.push("microtask"));
});
assertArrayEquals(order, ["microtask", "tick", "tick"]);
assertThrows(TypeError, () => queueMicrotask(null));
const controller = new AbortController();
const signal = controller.signal;
let called = 0;
signal.addEventListener("abort", event => {
    assert(event.target === signal);
    called++;
});
controller.abort("stop");
controller.abort("again");
assert(called, 1);
assert(signal.reason, "stop");
assertThrows(DOMException, () => AbortSignal.abort().throwIfAborted());
const timeout = AbortSignal.timeout(1);
await new Promise(resolve => timeout.addEventListener("abort", resolve));
assert(timeout.reason.name, "TimeoutError");
console.log("web ok");
