//! In-process TS/TSX frontend. Only JavaScript crosses back into QuickJS.
mod cache;
mod namespace;
mod resolve;
mod web;

use std::{
    ffi::{CStr, c_char},
    panic::catch_unwind,
    path::Path,
    ptr, slice, str,
};

use oxc_allocator::Allocator;
use oxc_codegen::{Codegen, CodegenOptions, CommentOptions};
use oxc_diagnostics::Diagnostics;
use oxc_parser::Parser;
use oxc_semantic::SemanticBuilder;
use oxc_span::{GetSpan, SourceType};
use oxc_transformer::{JsxOptions, JsxRuntime, TransformOptions, Transformer};

fn check(diagnostics: &Diagnostics, source: &str) -> Result<(), String> {
    if let Some(error) = diagnostics.errors().next() {
        let offset = error
            .labels
            .first()
            .map_or(0, |label| label.offset() as usize);
        let prefix = &source[..source.floor_char_boundary(offset)];
        let line = prefix.bytes().filter(|&b| b == b'\n').count() + 1;
        let column = prefix.rsplit('\n').next().unwrap_or("").chars().count() + 1;
        return Err(format!("{line}:{column}: {error}"));
    }
    Ok(())
}

fn transform(filename: &CStr, input: &[u8]) -> Result<String, String> {
    let filename = filename.to_str().map_err(|_| "invalid UTF-8 filename")?;
    let path = Path::new(filename);
    let source_type = SourceType::from_path(path)
        .map_err(|e| e.to_string())?
        .with_module(true);
    if source_type.is_typescript_definition() {
        return Err("cannot execute a TypeScript declaration file".into());
    }
    let source = str::from_utf8(input).map_err(|_| "invalid UTF-8 source")?;
    let arena = Allocator::default();
    // Borrow the file buffer directly for the duration of the transform.
    let parsed = Parser::new(&arena, source, source_type).parse();
    check(&parsed.diagnostics, source)?;
    let mut program = parsed.program;

    // Binding information is needed for import elision and enum lowering.
    // No type inference, project lookup or resolution of type-only imports.
    let bound = SemanticBuilder::new_compiler()
        .with_enum_eval(true)
        .build(&program);
    check(&bound.diagnostics, source)?;
    let namespaces = namespace::Namespaces::collect(&program);
    let mut options = TransformOptions::default();
    if source_type.is_jsx() {
        options.jsx.import_source = Some("qjs:jsx".into());
        // A leading factory pragma implies classic JSX. Oxc applies explicit
        // @jsxRuntime and @jsxImportSource directives during the transform.
        if let Some(first) = program.body.first() {
            let leading = program
                .comments
                .iter()
                .take_while(|c| c.span.start < first.span().start);
            for comment in leading {
                let text = comment.content_span().source_text(source);
                if text
                    .split_ascii_whitespace()
                    .any(|word| word == "@jsx" || word == "@jsxFrag")
                {
                    options.jsx.runtime = JsxRuntime::Classic;
                    break;
                }
            }
        }
    } else {
        options.jsx = JsxOptions::disable();
    }
    let transformed = Transformer::new(&arena, path, &options)
        .build_with_scoping(bound.semantic.into_scoping(), &mut program);
    check(&transformed.diagnostics, source)?;
    namespaces.rewrite(&arena, &mut program, &transformed.scoping);
    // Comments (including JSX purity annotations) have served their purpose.
    // Preserve line breaks in the emitted code for readable runtime stacks.
    let codegen = CodegenOptions {
        comments: CommentOptions::disabled(),
        ..Default::default()
    };
    Ok(Codegen::new().with_options(codegen).build(&program).code)
}

#[repr(C)]
pub struct Output {
    data: *mut u8,
    len: usize,
    error: bool,
}

/// # Safety
/// The caller must supply a NUL-terminated filename and a readable input of
/// `len` bytes. Release the returned buffer with qjs_ts_free, even on error.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qjs_ts_transform(
    filename: *const c_char,
    input: *const u8,
    len: usize,
) -> Output {
    let result = catch_unwind(|| unsafe {
        cache::transform(CStr::from_ptr(filename), slice::from_raw_parts(input, len))
    })
    .unwrap_or_else(|_| Err("internal TypeScript transform failure".into()));
    output(result)
}

fn output(result: Result<String, String>) -> Output {
    let error = result.is_err();
    let mut bytes = result.unwrap_or_else(|message| message).into_bytes();
    let len = bytes.len();
    bytes.push(0); // JS_Eval requires a sentinel, even for empty input.
    Output {
        data: Box::into_raw(bytes.into_boxed_slice()).cast(),
        len,
        error,
    }
}

/// # Safety
/// `output` must be an unmodified result of a TS frontend operation, freed only once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn qjs_ts_free(output: Output) {
    let ptr = ptr::slice_from_raw_parts_mut(output.data, output.len + 1);
    unsafe { drop(Box::from_raw(ptr)) };
}

/// The loader only compiles this built-in module when a TSX file imports it.
#[unsafe(no_mangle)]
pub extern "C" fn qjs_jsx_runtime() -> *const c_char {
    concat!(include_str!("../jsx-runtime.js"), "\0")
        .as_ptr()
        .cast()
}
