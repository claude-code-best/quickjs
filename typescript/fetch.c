/* Nonblocking HTTP(S) transport for qjs-ts. JS drives each transfer from
   the existing QuickJS event loop and handles redirects and cancellation. */
#include <stdlib.h>
#include <string.h>
#include <curl/curl.h>
#include "quickjs.h"
#include "cutils.h"

#define BODY_LIMIT (32 * 1024 * 1024)
#define HEADER_LIMIT (128 * 1024)

typedef struct {
    CURLM *multi;
    CURL *easy;
    struct curl_slist *fields;
    DynBuf headers, body;
} Transfer;

static JSClassID transfer_class_id;

static void transfer_free(JSRuntime *rt, JSValue obj)
{
    Transfer *t = JS_GetOpaque(obj, transfer_class_id);
    if (!t)
        return;
    if (t->multi && t->easy)
        curl_multi_remove_handle(t->multi, t->easy);
    if (t->easy)
        curl_easy_cleanup(t->easy);
    if (t->multi)
        curl_multi_cleanup(t->multi);
    curl_slist_free_all(t->fields);
    dbuf_free(&t->headers);
    dbuf_free(&t->body);
    js_free_rt(rt, t);
}

static size_t write_body(char *data, size_t size, size_t n, void *opaque)
{
    Transfer *t = opaque;
    size_t len = size * n;

    if (len > BODY_LIMIT - t->body.size ||
        dbuf_put(&t->body, (uint8_t *)data, len))
        return 0;
    return len;
}

static size_t write_header(char *data, size_t size, size_t n, void *opaque)
{
    Transfer *t = opaque;
    size_t len = size * n;

    /* Discard interim responses such as 100 Continue. */
    if (len >= 5 && !memcmp(data, "HTTP/", 5))
        t->headers.size = 0;
    if (len > HEADER_LIMIT - t->headers.size ||
        dbuf_put(&t->headers, (uint8_t *)data, len))
        return 0;
    return len;
}

static const char *http_string(JSContext *ctx, JSValueConst value)
{
    size_t len;
    const char *s = JS_ToCStringLen(ctx, &len, value);
    if (s && strcspn(s, "\r\n") != len) {
        JS_FreeCString(ctx, s);
        JS_ThrowTypeError(ctx, "Invalid HTTP request");
        return NULL;
    }
    return s;
}

/* start(url, method, body: ArrayBuffer | null, ...headerLines).
   All input strings and bytes are copied before returning to JS. */
static JSValue transfer_start(JSContext *ctx, JSValueConst this_val,
                              int argc, JSValueConst *argv)
{
    JSRuntime *rt = JS_GetRuntime(ctx);
    const char *url = NULL, *method = NULL;
    const char *ca_file;
    JSValue obj;
    Transfer *t;
    size_t remaining = HEADER_LIMIT;
    int i;

    obj = JS_NewObjectClass(ctx, transfer_class_id);
    if (JS_IsException(obj))
        return obj;
    t = js_mallocz(ctx, sizeof(*t));
    if (!t)
        goto fail;
    JS_SetOpaque(obj, t);
    dbuf_init2(&t->body, rt, (DynBufReallocFunc *)js_realloc_rt);
    dbuf_init2(&t->headers, rt, (DynBufReallocFunc *)js_realloc_rt);
    t->easy = curl_easy_init();
    t->multi = curl_multi_init();
    if (!t->easy || !t->multi)
        goto config_error;
    url = http_string(ctx, argv[0]);
    if (!url)
        goto fail;
    method = http_string(ctx, argv[1]);
    if (!method)
        goto fail;
    for (i = 3; i < argc; i++) {
        const char *line = http_string(ctx, argv[i]);
        struct curl_slist *fields;
        if (!line)
            goto fail;
        if (strlen(line) + 2 > remaining) {
            JS_FreeCString(ctx, line);
            JS_ThrowRangeError(ctx, "HTTP request headers exceed 128 KiB");
            goto fail;
        }
        remaining -= strlen(line) + 2;
        fields = curl_slist_append(t->fields, line);
        JS_FreeCString(ctx, line);
        if (!fields) {
            JS_ThrowOutOfMemory(ctx);
            goto fail;
        }
        t->fields = fields;
    }

#define SET(opt, value) do {                                          \
    if (curl_easy_setopt(t->easy, CURLOPT_##opt, value) != CURLE_OK)   \
        goto config_error;                                            \
} while (0)
    SET(PROTOCOLS_STR, "http,https");
    SET(DISALLOW_USERNAME_IN_URL, 1L);
    SET(URL, url);
    ca_file = getenv("SSL_CERT_FILE");
    if (ca_file && *ca_file)
        SET(CAINFO, ca_file);
    SET(NOSIGNAL, 1L);
    SET(TIMEOUT, 30L);
    SET(ACCEPT_ENCODING, "");
    SET(HTTPHEADER, t->fields);
    SET(HEADERFUNCTION, write_header);
    SET(HEADERDATA, t);
    SET(WRITEFUNCTION, write_body);
    SET(WRITEDATA, t);
    if (!JS_IsNull(argv[2])) {
        size_t len;
        uint8_t *bytes = JS_GetArrayBuffer(ctx, &len, argv[2]);
        if (!bytes)
            goto fail;
        if (len > BODY_LIMIT) {
            JS_ThrowRangeError(ctx, "HTTP request exceeds 32 MiB");
            goto fail;
        }
        SET(POSTFIELDSIZE, (long)len);
        SET(COPYPOSTFIELDS, (const char *)bytes);
    }
    if (!strcmp(method, "HEAD"))
        SET(NOBODY, 1L);
    SET(CUSTOMREQUEST, method);
#undef SET
    if (curl_multi_add_handle(t->multi, t->easy) != CURLM_OK)
        goto config_error;
    JS_FreeCString(ctx, url);
    JS_FreeCString(ctx, method);
    return obj;
 config_error:
    JS_ThrowTypeError(ctx, "Cannot configure HTTP transfer");
 fail:
    JS_FreeCString(ctx, url);
    JS_FreeCString(ctx, method);
    JS_FreeValue(ctx, obj);
    return JS_EXCEPTION;
}

static JSValue transfer_poll(JSContext *ctx, JSValueConst this_val,
                             int argc, JSValueConst *argv)
{
    Transfer *t = JS_GetOpaque2(ctx, argv[0], transfer_class_id);
    CURLMsg *msg;
    int pending;
    JSValue result, value;

    if (!t)
        return JS_EXCEPTION;
    if (curl_multi_perform(t->multi, &pending) != CURLM_OK)
        return JS_ThrowTypeError(ctx, "HTTP transfer failed");
    if (pending)
        return JS_UNDEFINED;
    msg = curl_multi_info_read(t->multi, &pending);
    if (!msg || msg->msg != CURLMSG_DONE)
        return JS_ThrowTypeError(ctx, "Missing HTTP response");
    if (msg->data.result != CURLE_OK)
        return JS_ThrowTypeError(ctx, "fetch failed: %s",
                                 curl_easy_strerror(msg->data.result));

    if (!t->headers.size)
        return JS_ThrowTypeError(ctx, "Missing HTTP response headers");
    result = JS_NewObjectProto(ctx, JS_NULL);
    if (JS_IsException(result))
        return result;
    value = JS_NewStringLen(ctx, (const char *)t->headers.buf, t->headers.size);
    if (JS_IsException(value) || JS_SetPropertyStr(ctx, result, "headers", value) < 0)
        goto fail;
    value = JS_NewArrayBufferCopy(ctx, t->body.buf, t->body.size);
    if (JS_IsException(value) || JS_SetPropertyStr(ctx, result, "body", value) < 0)
        goto fail;
    return result;
 fail:
    JS_FreeValue(ctx, result);
    return JS_EXCEPTION;
}

static JSValue transfer_close(JSContext *ctx, JSValueConst this_val,
                              int argc, JSValueConst *argv)
{
    if (!JS_GetOpaque2(ctx, argv[0], transfer_class_id))
        return JS_EXCEPTION;
    transfer_free(JS_GetRuntime(ctx), argv[0]);
    JS_SetOpaque(argv[0], NULL);
    return JS_UNDEFINED;
}

static const JSCFunctionListEntry transport_funcs[] = {
    JS_CFUNC_DEF("start", 3, transfer_start),
    JS_CFUNC_DEF("poll", 1, transfer_poll),
    JS_CFUNC_DEF("close", 1, transfer_close),
};

static int transport_init(JSContext *ctx, JSModuleDef *m)
{
    static const JSClassDef cls = {
        .class_name = "HTTPTransfer",
        .finalizer = transfer_free,
    };
    JSRuntime *rt = JS_GetRuntime(ctx);

    JS_NewClassID(&transfer_class_id);
    if (!JS_IsRegisteredClass(rt, transfer_class_id) &&
        JS_NewClass(rt, transfer_class_id, &cls) < 0)
        return -1;
    return JS_SetModuleExportList(ctx, m, transport_funcs, countof(transport_funcs));
}

JSModuleDef *js_init_module_transport(JSContext *ctx, const char *name)
{
    JSModuleDef *m = JS_NewCModule(ctx, name, transport_init);
    if (!m || JS_AddModuleExportList(ctx, m, transport_funcs, countof(transport_funcs)) < 0)
        return NULL;
    return m;
}
