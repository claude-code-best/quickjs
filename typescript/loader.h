/* Optional in-process TypeScript frontend for the QuickJS CLI. */
#ifndef QJS_TS_LOADER_H
#define QJS_TS_LOADER_H

#include <stdbool.h>
#include "quickjs.h"

bool js_ts_enable_cache(const char *dir);
int js_ts_is_source(const char *filename);
JSValue js_ts_compile_main(JSContext *ctx, const char *filename,
                           const void *buf, size_t len);
void js_ts_install_loader(JSRuntime *rt);

#endif
