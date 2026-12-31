//! Translated code calls functions of the program, and is called by it, through the table of functions (core/src/wj.rs).
fn main() { for a in ["--export-table", "--growable-table"] { println!("cargo:rustc-link-arg-cdylib={a}"); } }
