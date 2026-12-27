//! Resolve installed ESM packages relative to the importing file. Local paths
//! and QuickJS built-ins never need to initialize the resolver.
use std::{
    ffi::{CStr, c_char},
    panic::catch_unwind,
    path,
    sync::LazyLock,
};

use oxc_resolver::{ResolveOptions, Resolver};

use super::{Output, output};

static PACKAGES: LazyLock<Resolver> = LazyLock::new(|| {
    Resolver::new(ResolveOptions {
        condition_names: vec!["quickjs".into(), "import".into()],
        main_fields: vec!["module".into(), "main".into()],
        extensions: [".js", ".mjs", ".ts", ".tsx", ".mts", ".json"]
            .map(String::from)
            .into(),
        // Use the same source fallback as relative imports for packages
        // whose exports point to the future JavaScript output.
        extension_alias: vec![
            (
                ".js".into(),
                vec![".js".into(), ".ts".into(), ".tsx".into()],
            ),
            (".mjs".into(), vec![".mjs".into(), ".mts".into()]),
        ],
        node_path: false,
        ..ResolveOptions::default()
    })
});

fn resolve(base: &CStr, name: &CStr) -> Result<String, String> {
    let base = base.to_str().map_err(|_| "invalid UTF-8 importer")?;
    let name = name.to_str().map_err(|_| "invalid UTF-8 specifier")?;
    // Do not let path normalization or a URL bypass a package's exports.
    let bare = name.strip_prefix('#').unwrap_or(name);
    if bare.contains([':', '\\', '%', '?', '#'])
        || bare
            .split('/')
            .any(|s| matches!(s, "" | "." | ".." | "node_modules"))
    {
        return Err("invalid package specifier".into());
    }
    let file = path::absolute(base).map_err(|e| e.to_string())?;
    let resolved = PACKAGES
        .resolve_file(file, name)
        .map_err(|e| e.to_string())?;
    let path = resolved.path();
    if matches!(
        path.extension().and_then(|e| e.to_str()),
        Some("so" | "node" | "cjs" | "cts")
    ) {
        return Err("expected an ES module".into());
    }
    path.to_str()
        .map(String::from)
        .ok_or_else(|| "invalid UTF-8 package path".into())
}

/// # Safety
/// Both pointers must be NUL-terminated. Release the result with qjs_ts_free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qjs_ts_resolve(base: *const c_char, name: *const c_char) -> Output {
    output(
        catch_unwind(|| unsafe { resolve(CStr::from_ptr(base), CStr::from_ptr(name)) })
            .unwrap_or_else(|_| Err("internal package resolution failure".into())),
    )
}
