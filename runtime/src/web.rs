//! Web pages in the browser version: host/src/web.rs as the programs have it, with a browser that the server of the page
//! starts on its computer (browser.ts in PhoneTab). The pipe to it is a WebSocket (www/web.js).
#[path = "../../host/src/web.rs"]
mod host;
pub use host::{home, kb, said, tell};

mod os {
    pub mod browser {
        #[link(wasm_import_module = "env")]
        extern "C" {
            /// Does the server have a browser for us?
            fn js_web_there() -> i32;
            fn js_web_open(p: *const u8, n: usize) -> i32;
            /// Bytes taken; 0: the other end is gone
            fn js_web_write(h: i32, p: *const u8, n: usize) -> i32;
            /// Bytes that have come; below 0: the other end is gone
            fn js_web_read(h: i32, p: *mut u8, n: usize) -> i32;
            fn js_web_close(h: i32);
        }
        pub const OFF: &str = "";
        pub fn more(_: &mut Vec<String>) {}
        pub fn find() -> Option<String> { (unsafe { js_web_there() } != 0).then(String::new) }
        pub fn kb(_: u32) -> u64 { 0 }
        pub struct Proc(i32);
        impl Proc {
            /// How it starts is up to the server. It only hears which folder, language and scale.
            pub fn start(_exe: &str, args: &[String]) -> Result<Proc, String> {
                let of = |k: &str| args.iter().find_map(|a| a.strip_prefix(k)).unwrap_or("");
                let q = format!("app={}&lang={}&scale={}", of("--user-data-dir="), of("--lang="), of("--force-device-scale-factor="));
                Ok(Proc(unsafe { js_web_open(q.as_ptr(), q.len()) }))
            }
            pub fn id(&self) -> u32 { 0 }
            pub fn write(&mut self, b: &[u8]) -> usize { if self.0 == 0 { 0 } else { unsafe { js_web_write(self.0, b.as_ptr(), b.len()) as usize } } }
            pub fn read(&mut self, to: &mut Vec<u8>, most: usize) -> bool {
                if self.0 == 0 { return false; }
                let mut b = vec![0u8; 65536];
                loop {
                    let n = unsafe { js_web_read(self.0, b.as_mut_ptr(), b.len()) };
                    if n <= 0 { return n == 0; }
                    to.extend_from_slice(&b[..n as usize]);
                    if to.len() > most { return true; }
                }
            }
            pub fn hang_up(&mut self) { if self.0 != 0 { unsafe { js_web_close(self.0) } self.0 = 0; } }
            /// The server sees to it that it ends.
            pub fn finish(&mut self, _ms: u32) {}
        }
        impl Drop for Proc { fn drop(&mut self) { self.hang_up(); } }
    }
}
