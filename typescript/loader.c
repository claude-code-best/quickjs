/* TypeScript support for qjs-ts. The regular qjs and libquickjs stay C-only. */
#include <stdbool.h>
#include <sys/stat.h>
#include "cutils.h"
#include "quickjs-libc.h"
#include "loader.h"

/* Matches Output in src/lib.rs. Rust owns both code and diagnostic buffers. */
typedef struct {
    char *data;
    size_t len;
    bool error;
} TSOutput;

extern TSOutput qjs_ts_transform(const char *filename, const uint8_t *buf, size_t len);
extern TSOutput qjs_ts_resolve(const char *base, const char *name);
extern void qjs_ts_free(TSOutput output);
extern const char *qjs_jsx_runtime(void);

int js_ts_is_source(const char *filename)
{
    return has_suffix(filename, ".ts") || has_suffix(filename, ".tsx") ||
           has_suffix(filename, ".mts");
}

static JSValue compile_ts(JSContext *ctx, const char *filename,
                          const uint8_t *buf, size_t len)
{
    TSOutput out = qjs_ts_transform(filename, buf, len);
    JSValue val;

    if (out.error)
        val = JS_ThrowSyntaxError(ctx, "%s:%s", filename, out.data);
    else
        val = JS_Eval(ctx, out.data, out.len, filename,
                      JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
    qjs_ts_free(out);
    return val;
}

JSValue js_ts_compile_main(JSContext *ctx, const char *filename,
                           const void *buf, size_t len)
{
    char *path;
    JSValue val;

    if (!js_ts_is_source(filename))
        return JS_Eval(ctx, buf, len, filename,
                       JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
    path = realpath(filename, NULL);
    val = compile_ts(ctx, path ? path : filename, buf, len);
    free(path);
    return val;
}

static int is_file(const char *path)
{
    struct stat st;
    return stat(path, &st) == 0 && S_ISREG(st.st_mode);
}

static char *normalize(JSContext *ctx, const char *base, const char *name,
                       void *opaque)
{
    static const char *const suffixes[] = {
        ".ts", ".tsx", ".mts", ".js", ".mjs",
        "/index.ts", "/index.tsx", "/index.mts", "/index.js", "/index.mjs",
    };
    const JSMainFile *entry = opaque;
    const char *slash;
    char *path, *resolved;
    size_t dir_len = 0, len, i;

    if (entry && !strcmp(base, entry->name))
        base = entry->path;
    if (name[0] != '/') {
        if (strstart(name, "./", NULL) || strstart(name, "../", NULL)) {
            slash = strrchr(base, '/');
            if (slash)
                dir_len = slash + 1 - base;
        } else {
            TSOutput out;

            if (!strcmp(name, "std") || !strcmp(name, "os") ||
                !strcmp(name, "qjs:web") || !strcmp(name, "qjs:transport") ||
                !strcmp(name, "qjs:jsx") || !strcmp(name, "qjs:jsx/jsx-runtime"))
                return js_strdup(ctx, name);
            out = qjs_ts_resolve(base, name);
            if (out.error) {
                JS_ThrowReferenceError(ctx, "cannot resolve '%s' from '%s': %s",
                                       name, base, out.data);
                path = NULL;
            } else {
                path = js_strdup(ctx, entry && !strcmp(out.data, entry->path)
                                 ? entry->name : out.data);
            }
            qjs_ts_free(out);
            return path;
        }
    }
    len = dir_len + strlen(name);
    path = js_malloc(ctx, len + sizeof("/index.tsx"));
    if (!path)
        return NULL;
    memcpy(path, base, dir_len);
    strcpy(path + dir_len, name);

    /* Resolve before the engine looks in its module table. Exact files win. */
    if (!js_ts_is_source(name) && !is_file(path)) {
        if (has_suffix(name, ".js")) {
            strcpy(path + len - 3, ".ts");
            if (!is_file(path)) {
                strcpy(path + len - 3, ".tsx");
                if (!is_file(path))
                    strcpy(path + len - 3, ".js");
            }
        } else if (has_suffix(name, ".mjs")) {
            strcpy(path + len - 4, ".mts");
            if (!is_file(path))
                strcpy(path + len - 4, ".mjs");
        } else if (!has_suffix(name, ".so") && !has_suffix(name, ".json")) {
            for (i = 0; i < countof(suffixes); i++) {
                strcpy(path + len, suffixes[i]);
                if (is_file(path))
                    break;
            }
            if (i == countof(suffixes))
                path[len] = '\0';
        }
    }
    resolved = realpath(path, NULL);
    if (resolved) {
        js_free(ctx, path);
        path = js_strdup(ctx, entry && !strcmp(resolved, entry->path)
                         ? entry->name : resolved);
        free(resolved);
    }
    return path;
}

static JSModuleDef *load_module(JSContext *ctx, const char *name,
                                void *opaque, JSValueConst attributes)
{
    size_t len;
    uint8_t *buf;
    JSValue val;
    JSModuleDef *m;
    int type;
    int builtin = !strcmp(name, "qjs:jsx/jsx-runtime") || !strcmp(name, "qjs:jsx");

    if (!builtin && !js_ts_is_source(name))
        return js_module_loader(ctx, name, opaque, attributes);
    type = js_module_import_type(ctx, attributes);
    if (type < 0)
        return NULL;
    if (type != JS_IMPORT_TYPE_JS)
        return js_module_loader(ctx, name, opaque, attributes);

    if (builtin) {
        const char *source = qjs_jsx_runtime();
        val = JS_Eval(ctx, source, strlen(source), name,
                      JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
    } else {
        buf = js_load_file(ctx, &len, name);
        if (!buf) {
            JS_ThrowReferenceError(ctx, "could not load module filename '%s'", name);
            return NULL;
        }
        val = compile_ts(ctx, name, buf, len);
        js_free(ctx, buf);
    }
    if (JS_IsException(val))
        return NULL;
    if (js_module_set_import_meta(ctx, val, name[0] != '/', FALSE) < 0) {
        JS_FreeValue(ctx, val);
        return NULL;
    }
    m = JS_VALUE_GET_PTR(val);
    JS_FreeValue(ctx, val); /* The module table keeps a reference. */
    return m;
}

void js_ts_install_loader(JSRuntime *rt, JSMainFile *entry)
{
    JS_SetModuleLoaderFunc2(rt, normalize, load_module, js_module_check_attributes, entry);
}
