//! Optional cache of generated JS, never QuickJS bytecode. One entry per path.
//! A checksum detects stale or damaged files. The directory must be trusted.
use std::{
    ffi::{CStr, OsStr, c_char},
    fs::{self, OpenOptions},
    io::{self, Write},
    os::unix::{
        ffi::OsStrExt,
        fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
    sync::OnceLock,
};

static DIRECTORY: OnceLock<PathBuf> = OnceLock::new();

/// # Safety
/// `dir` must be a NUL-terminated path. Called once, before running user code.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn js_ts_enable_cache(dir: *const c_char) -> bool {
    let dir = OsStr::from_bytes(unsafe { CStr::from_ptr(dir) }.to_bytes());
    let Ok(path) = fs::canonicalize(dir) else {
        return false;
    };
    let Ok(meta) = path.metadata() else {
        return false;
    };
    meta.is_dir()
        && meta.uid() == unsafe { libc::geteuid() }
        && meta.mode() & 0o777 == 0o700
        && DIRECTORY.set(path).is_ok()
}

pub fn transform(filename: &CStr, input: &[u8]) -> Result<String, String> {
    // Disk I/O typically costs more than transforming tiny dependencies.
    let Some(dir) = DIRECTORY.get().filter(|_| input.len() >= 4096) else {
        return super::transform(filename, input);
    };
    let key = blake3::hash(filename.to_bytes());
    let path = dir.join(format!("{}.qjs-ts", key.to_hex()));
    let mut hash = blake3::Hasher::new();
    // Invalidate on changes to transform logic, dependency versions or source.
    hash.update(b"qjs-ts-v1")
        .update(include_bytes!("lib.rs"))
        .update(include_bytes!("namespace.rs"))
        .update(include_bytes!("../Cargo.lock"))
        .update(key.as_bytes())
        .update(&(input.len() as u64).to_le_bytes())
        .update(input);

    if let Ok(mut entry) = fs::read(&path)
        && entry.len() >= blake3::OUT_LEN
    {
        let (code, checksum) = entry.split_at(entry.len() - blake3::OUT_LEN);
        if hash.clone().update(code).finalize().as_bytes() == checksum {
            entry.truncate(entry.len() - blake3::OUT_LEN);
            if let Ok(text) = String::from_utf8(entry) {
                return Ok(text);
            }
        }
    }
    let code = super::transform(filename, input)?;
    let checksum = hash.update(code.as_bytes()).finalize();
    // Cache failures never change the result of executing source.
    let _ = publish(&path, code.as_bytes(), checksum.as_bytes());
    Ok(code)
}

fn publish(path: &Path, code: &[u8], checksum: &[u8]) -> io::Result<()> {
    // Concurrent processes publish complete files. If another worker in this
    // process is already writing this path, it can finish populating the cache.
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&tmp)?;
    let result = file
        .write_all(code)
        .and_then(|_| file.write_all(checksum))
        .and_then(|_| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}
