//! URL parsing, component setters and form decoding use the same WHATWG parser.
use super::{Output, output};
use std::{panic::catch_unwind, slice, str};
use url::{Url, form_urlencoded, quirks as q};

fn url_op(request: &[u8]) -> Result<String, String> {
    let (op, input, value): (String, String, Option<String>) =
        serde_json::from_slice(request).map_err(|_| "Invalid URL arguments")?;
    if op == "params" {
        let pairs: Vec<_> = form_urlencoded::parse(input.as_bytes()).collect();
        return serde_json::to_string(&pairs).map_err(|e| e.to_string());
    }
    let mut url = if op == "parse"
        && let Some(base) = &value
    {
        Url::parse(base).and_then(|b| b.join(&input))
    } else {
        Url::parse(&input)
    }
    .map_err(|_| "Invalid URL")?;

    // Invalid component assignments leave the URL unchanged. Assigning href
    // goes through the normal parser instead, and throws on invalid input.
    if let Some(s) = value.as_deref() {
        match op.as_str() {
            "protocol" => q::set_protocol(&mut url, s).unwrap_or(()),
            "username" => q::set_username(&mut url, s).unwrap_or(()),
            "password" => q::set_password(&mut url, s).unwrap_or(()),
            "host" => q::set_host(&mut url, s).unwrap_or(()),
            "hostname" => q::set_hostname(&mut url, s).unwrap_or(()),
            "port" => q::set_port(&mut url, s).unwrap_or(()),
            "pathname" => q::set_pathname(&mut url, s),
            "search" => q::set_search(&mut url, s),
            "hash" => q::set_hash(&mut url, s),
            _ => (),
        };
    }
    Ok(serde_json::json!({
        "href": q::href(&url), "origin": q::origin(&url), "protocol": q::protocol(&url),
        "username": q::username(&url), "password": q::password(&url),
        "host": q::host(&url), "hostname": q::hostname(&url), "port": q::port(&url),
        "pathname": q::pathname(&url), "search": q::search(&url), "hash": q::hash(&url)
    })
    .to_string())
}

/// # Safety
/// The input buffer must be readable for len bytes. Free with qjs_ts_free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qjs_web_url(data: *const u8, len: usize) -> Output {
    output(
        catch_unwind(|| url_op(unsafe { slice::from_raw_parts(data, len) }))
            .unwrap_or_else(|_| Err("Invalid URL".into())),
    )
}

/// # Safety
/// The input must be readable for len bytes. pending receives the number of
/// trailing bytes to carry over to the next decode. Free with qjs_ts_free.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qjs_decode_utf8(
    data: *const u8,
    len: usize,
    fatal: bool,
    stream: bool,
    pending: *mut usize,
) -> Output {
    let bytes = unsafe { slice::from_raw_parts(data, len) };
    let mut rest = bytes;
    let mut text = String::with_capacity(len);
    while !rest.is_empty() {
        match str::from_utf8(rest) {
            Ok(s) => {
                text.push_str(s);
                rest = &[];
            }
            Err(err) => {
                let (valid, invalid) = rest.split_at(err.valid_up_to());
                text.push_str(str::from_utf8(valid).unwrap_or_default());
                if stream && err.error_len().is_none() {
                    rest = invalid;
                    break;
                }
                if fatal {
                    return output(Err("Invalid UTF-8".into()));
                }
                text.push(char::REPLACEMENT_CHARACTER);
                rest = &invalid[err.error_len().unwrap_or(invalid.len())..];
            }
        }
    }
    unsafe { *pending = rest.len() };
    output(Ok(text))
}
