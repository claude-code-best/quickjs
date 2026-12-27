/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { cors } from "hono/cors";
import { z } from "zod";
import { z as source } from "./node_modules/zod/src/index.ts";

function check(actual: unknown, expected: unknown) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// Exercise both the published ESM and the original TypeScript module graph.
for (const api of [z, source]) {
    for (const [schema, valid, invalid] of [
        [api.url(), "https://example.org/", "/relative"],
        [api.httpUrl(), "https://example.org/", "ftp://example.org/"],
        [api.ipv6(), "2001:db8::1", "2001:::1"],
        [api.base64(), "Zm9v", "%%%%"],
        [api.file(), new File(["hi"], "a.txt"), new Blob(["hi"])],
    ] as const) {
        check(schema.safeParse(valid).success, true);
        check(schema.safeParse(invalid).success, false);
    }
    const schema = api.object({ count: api.coerce.number().int() }).transform(async v => v.count + 1);
    check(await schema.parseAsync({ count: "41" }), 42);
    check((await schema.safeParseAsync({ count: "4.2" })).success, false);
}

const app = new Hono().use(cors());
app.get("/hello/:name", c => {
    setCookie(c, "a", "1");
    setCookie(c, "b", "2");
    return c.json([c.req.param("name"), c.req.query("q")]);
});
app.get("/jsx", c => c.html(<h1>{c.req.query("title")}</h1>));
app.post("/form", async c => c.json(await c.req.parseBody()));
app.post("/json", async c => c.json(await c.req.json(), 201));

const hello = await app.request("/hello/world?q=a+b");
check(hello.headers.get("access-control-allow-origin"), "*");
check(hello.headers.getSetCookie(), ["a=1; Path=/", "b=2; Path=/"]);
check(await hello.json(), ["world", "a b"]);
const html = await app.request("/jsx?title=%3C%26%3E");
check(await html.text(), "<h1>&lt;&amp;&gt;</h1>");
const form = await app.request("/form", { method: "POST", body: new URLSearchParams({ value: "ä +" }) });
check(await form.json(), { value: "ä +" });
const json = await app.request("/json", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: '{"count":42}',
});
check(json.status, 201);
check(await json.json(), { count: 42 });
check((await app.request("/missing")).status, 404);
console.log("Zod and Hono ok");
