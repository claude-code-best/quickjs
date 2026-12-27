/* Optional in-process TypeScript frontend for the QuickJS CLI. */
#ifndef QJS_TS_LOADER_H
#define QJS_TS_LOADER_H

#include <limits.h>
#include <stdbool.h>
#include "quickjs.h"

/* Matches Output in src/lib.rs. Rust owns both code and diagnostic buffers. */
typedef struct {
    char *data;
    size_t len;
    bool error;
} TSOutput;

void qjs_ts_free(TSOutput output);
int js_ts_init_web(JSContext *ctx);
bool js_ts_enable_cache(const char *dir);
int js_ts_is_source(const char *filename);
JSValue js_ts_compile_main(JSContext *ctx, const char *filename,
                           const void *buf, size_t len);
/* A JS entry retains its CLI spelling in stack traces. The loader also
   needs its absolute path to recognize imports back to the same module. */
typedef struct {
    const char *name;
    char path[PATH_MAX];
} JSMainFile;
void js_ts_install_loader(JSRuntime *rt, JSMainFile *entry);

#endif
