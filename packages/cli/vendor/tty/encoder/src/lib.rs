//! Deno's `node:zlib` Brotli encoder, for the generator that packs the terminal engine.
//!
//! One instance compresses one input: `input` hands out room for it, `compress`
//! encodes what was written there and returns the length, and `output` says where
//! the result is. A failure traps. Memory can move whenever an instance allocates,
//! so a caller takes a new view of it after each call.

use std::cell::RefCell;

thread_local! {
    static INPUT: RefCell<Vec<u8>> = RefCell::default();
    static OUTPUT: RefCell<Vec<u8>> = RefCell::default();
}

/// The encoder prices literals with `f32::log2`, which the linker resolves to this
/// symbol. Rust's own `log2f` for WASM is one unit in the last place away from the
/// correctly rounded result for thousands of small integers, and the encoder then
/// emits a different valid stream from the one the recipe pins. Removing this
/// definition, or renaming it, compiles and changes the output.
#[no_mangle]
pub extern "C" fn log2f(x: f32) -> f32 {
    (x as f64).log2() as f32
}

#[no_mangle]
pub extern "C" fn input(length: usize) -> *mut u8 {
    INPUT.with_borrow_mut(|input| {
        input.resize(length, 0);
        input.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn compress(quality: i32, lgwin: i32) -> usize {
    INPUT.with_borrow(|input| {
        OUTPUT.with_borrow_mut(|output| {
            let params = brotli::enc::BrotliEncoderParams {
                quality,
                lgwin,
                size_hint: input.len(),
                ..Default::default()
            };
            output.clear();
            brotli::BrotliCompress(&mut &input[..], output, &params).unwrap()
        })
    })
}

#[no_mangle]
pub extern "C" fn output() -> *const u8 {
    OUTPUT.with_borrow(|output| output.as_ptr())
}
