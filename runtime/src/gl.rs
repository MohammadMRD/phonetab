//! OpenGL ES on the graphics card of the computer, through WebGL 2 (www/gl.js). A function has a number there instead of an address.
use std::ffi::CStr;
use tinydroid_core::gl::host::Driver;

#[link(wasm_import_module = "env")]
extern "C" {
    /// Is there a card? 0: no, 1: yes
    fn js_gl_open() -> i32;
    fn js_gl_create() -> i32;
    fn js_gl_destroy(c: i32);
    fn js_gl_current(c: i32);
    /// The number of a function, 0 if there is none
    fn js_gl_find(p: *const u8, n: usize) -> i32;
    /// The window: the canvas gets this size, and framebuffer 0 leads there. Put what was drawn there on the screen
    fn js_gl_window(w: i32, h: i32);
    fn js_gl_show();
    fn js_gl_call(k: i32, i: *const u64, f: *const f32) -> f64;
}
pub struct WebGl;
impl WebGl {
    pub fn new() -> Result<Box<dyn Driver>, String> { if unsafe { js_gl_open() } != 0 { Ok(Box::new(WebGl)) } else { Err("this browser offers no graphics card".into()) } }
}
impl Driver for WebGl {
    // all contexts of the page see the same objects, so there is nothing to share
    fn create(&mut self, _share: u64) -> u64 { unsafe { js_gl_create() as u64 } }
    fn destroy(&mut self, c: u64) { unsafe { js_gl_destroy(c as i32) } }
    fn current(&mut self, c: u64) -> bool { unsafe { js_gl_current(c as i32) } true }
    fn address(&mut self, n: &CStr) -> usize { let n = n.to_bytes(); unsafe { js_gl_find(n.as_ptr(), n.len()) as usize } }
    fn call(&self, k: usize, i: &[u64; 16], f: &[f32; 16]) -> f64 { unsafe { js_gl_call(k as i32, i.as_ptr(), f.as_ptr()) } }
    fn es(&self) -> bool { true }
    fn window(&mut self, c: u64) -> Option<(i32, i32)> {
        let (w, h) = crate::screen()?;
        self.current(c);
        unsafe { js_gl_window(w, h) }
        Some((w, h))
    }
    fn show(&mut self, _look: &dyn Fn(i32, i32) -> u32) -> bool { unsafe { js_gl_show() } false }
}
