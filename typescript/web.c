/* Native primitives used by the embedded qjs-ts web APIs. */
#include <string.h>
#include "cutils.h"
#include "quickjs-libc.h"
#include "loader.h"

extern TSOutput qjs_web_url(const uint8_t *data, size_t len);
extern TSOutput qjs_decode_utf8(const uint8_t *data, size_t len, bool fatal,
                                bool stream, size_t *pending);

static JSValue web_url(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv)
{
    TSOutput out;
    JSValue result;
    size_t len;
    const char *s = JS_ToCStringLen(ctx, &len, argv[0]);
    if (!s)
        return JS_EXCEPTION;
    out = qjs_web_url((const uint8_t *)s, len);
    JS_FreeCString(ctx, s);
    result = out.error ? JS_ThrowTypeError(ctx, "%s", out.data) :
        JS_ParseJSON(ctx, out.data, out.len, "<URL>");
    qjs_ts_free(out);
    return result;
}

static JSValue web_encode(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv)
{
    size_t len;
    JSValue result;
    const char *s = JS_ToCStringLen(ctx, &len, argv[0]);
    if (!s)
        return JS_EXCEPTION;
    result = JS_NewUint8ArrayCopy(ctx, (const uint8_t *)s, len);
    JS_FreeCString(ctx, s);
    return result;
}

static JSValue web_decode(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv)
{
    JSValue buffer, result, text;
    size_t offset, len, size, pending = 0;
    uint8_t *data, *copy;
    TSOutput out;

    buffer = JS_GetTypedArrayBuffer(ctx, argv[0], &offset, &len, NULL);
    if (JS_IsException(buffer))
        return JS_EXCEPTION;
    data = JS_GetArrayBuffer(ctx, &size, buffer);
    if (!data) {
        JS_FreeValue(ctx, buffer);
        return JS_EXCEPTION;
    }
    /* A view may be backed by shared memory. Rust requires an immutable
       slice for the entire decode, including UTF-8 validation. */
    copy = js_malloc(ctx, len ? len : 1);
    if (!copy) {
        JS_FreeValue(ctx, buffer);
        return JS_EXCEPTION;
    }
    memcpy(copy, data + offset, len);
    JS_FreeValue(ctx, buffer);
    out = qjs_decode_utf8(copy, len, JS_ToBool(ctx, argv[1]),
                          JS_ToBool(ctx, argv[2]), &pending);
    js_free(ctx, copy);
    text = out.error ? JS_ThrowTypeError(ctx, "%s", out.data) :
        JS_NewStringLen(ctx, out.data, out.len);
    qjs_ts_free(out);
    if (JS_IsException(text))
        return JS_EXCEPTION;
    result = JS_NewArray(ctx);
    if (JS_IsException(result)) {
        JS_FreeValue(ctx, text);
        return JS_EXCEPTION;
    }
    if (JS_DefinePropertyValueUint32(ctx, result, 0, text, JS_PROP_C_W_E) < 0 ||
        JS_DefinePropertyValueUint32(ctx, result, 1, JS_NewInt32(ctx, pending),
                                     JS_PROP_C_W_E) < 0) {
        JS_FreeValue(ctx, result);
        return JS_EXCEPTION;
    }
    return result;
}

static const JSCFunctionListEntry web_exports[] = {
    JS_CFUNC_DEF("urlOp", 1, web_url),
    JS_CFUNC_DEF("encode", 1, web_encode),
    JS_CFUNC_DEF("decode", 3, web_decode),
};

static int web_init(JSContext *ctx, JSModuleDef *m)
{
    return JS_SetModuleExportList(ctx, m, web_exports, countof(web_exports));
}

static int run_builtin(JSContext *ctx, const uint8_t *data, size_t len)
{
    JSValue module = JS_ReadObject(ctx, data, len, JS_READ_OBJ_BYTECODE);
    JSValue result;
    if (JS_IsException(module))
        return -1;
    if (JS_ResolveModule(ctx, module) < 0) {
        JS_FreeValue(ctx, module);
        return -1;
    }
    result = js_std_await(ctx, JS_EvalFunction(ctx, module));
    if (JS_IsException(result))
        return -1;
    JS_FreeValue(ctx, result);
    return 0;
}

extern const uint8_t qjsc_web[];
extern const uint32_t qjsc_web_size;
extern const uint8_t qjsc_fetch[];
extern const uint32_t qjsc_fetch_size;
JSModuleDef *js_init_module_transport(JSContext *ctx, const char *name);

int js_ts_init_web(JSContext *ctx)
{
    JSModuleDef *m = JS_NewCModule(ctx, "qjs:web", web_init);
    if (!m || JS_AddModuleExportList(ctx, m, web_exports, countof(web_exports)) < 0)
        return -1;
    if (run_builtin(ctx, qjsc_web, qjsc_web_size) < 0 ||
        !js_init_module_transport(ctx, "qjs:transport"))
        return -1;
    return run_builtin(ctx, qjsc_fetch, qjsc_fetch_size);
}
