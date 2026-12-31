//! ARM64 code of apps, translated into WebAssembly while it runs, as core/src/wj.rs does it for Java code.
//!
//! The interpreter stays, and counts how often it comes to a block. From one that comes often a unit is made: the blocks that direct jumps lead to
//! from there, in their order, in a loop over a table for the ways back. Registers are in locals, and what is written goes to `Cpu` at once. So the
//! interpreter can do any instruction that is not known here (`one`), and an access to memory that is not there is left to it before anything has
//! changed. Of flags only the two numbers that were compared are kept, until somebody asks who does not stand next to the comparison (`flags`).
//! Calls go from unit to unit (`call`). Units wait for a moment, so that one module holds several of them (`make`). What happens is what the
//! interpreter would do, bit for bit: wtest.rs compares the two.
pub mod info;
mod wvec;
pub mod wtest;
use super::cpu::*;
use super::fpu::{self, CARE};
use crate::wj::{leb, sleb, Make};
use info::{info, K};
use std::collections::{HashMap, HashSet};
use std::mem::offset_of;

/// Why a unit ends: go on where `pc` says; something is in `stop`, or what is known may not be true any more; the interpreter has to do the instruction at `pc`
const NEXT: i32 = 0;
const STOP: i32 = 1;
const INTERP: i32 = 2;
/// How often a block has to come before it is translated, as long as there is little code; with every `STEP` bytes of modules twice as often, three times
/// at most: what comes now and then in a big app would fill the memory and never pay for its translation
const HOT: u16 = 40;
const STEP: usize = 2 << 20;
/// The most instructions and blocks in a unit, and how far from its first one they may be
const MAXI: usize = 3000;
const MAXH: usize = 1200;
const WINDOW: u64 = 1 << 17;
/// A module costs the browser much more than its code: units wait until there are so many of them, or so many bytes, but not longer than this (ns)
const BATCH: usize = 24;
const BYTES: usize = 300 << 10;
const WAIT: u64 = 40_000_000;
/// After so many units that were thrown away, no more are made: modules never go away, and an app that changes its code again and again would fill the memory
const GONE: u32 = 4000;
/// So many calls lie on the stack of the machine at most
const DEEP: u32 = 120;
/// Places in the table of goals that were looked for last, less one
const MASK: usize = (1 << 16) - 1;
const LOW: u64 = 0x1000;

static mut MAKE: Option<Make> = None;
/// Without this everything is interpreted
pub fn offer(f: Make) { unsafe { MAKE = Some(f); } }
static mut FUSED: bool = false;
/// The browser multiplies and adds in one step, with one rounding (`relaxed_madd` leaves that open: the page has tried it)
pub fn fuse() { unsafe { FUSED = true; } }
pub(super) fn fused() -> bool { unsafe { FUSED } }
struct Unit { lo: u64, hi: u64, at: u32, heads: Box<[u32]>, /* code elsewhere that it knows: functions of ours that it calls */ knows: Box<[u64]> }
#[derive(Default)]
pub struct Stats { pub units: u32, pub insns: usize, pub bytes: usize, pub gone: u32, pub ns: u64, pub failed: u32, /* instructions with code of their own, and those that the interpreter does */ pub native: u32, pub slow: u32 }
struct State { /* where a block is: function and piece; function 0: in a unit that waits for its module */ map: HashMap<u32, (u32, u32)>, /* those units, and since when the first one waits */ wait: Vec<Gen>, since: u64, /* address, function, piece: what was asked last; function 0: not there */ near: Box<[[u32; 3]]>, heat: Box<[u16]>, units: Vec<Unit>, depth: u32, st: Stats }
static mut S: Option<State> = None;
#[allow(static_mut_refs)]
fn s() -> &'static mut State { unsafe { S.get_or_insert_with(|| State { map: HashMap::new(), near: vec![[0; 3]; MASK + 1].into(), heat: vec![0; MASK + 1].into(), wait: vec![], since: 0, units: vec![], depth: 0, st: Stats::default() }) } }
pub fn on() -> bool { unsafe { MAKE.is_some() } }
pub fn why() -> Option<&'static str> { if on() { None } else { Some("the translator is turned off") } }
#[allow(static_mut_refs)]
pub fn stats() -> &'static Stats { static NONE: Stats = Stats { units: 0, insns: 0, bytes: 0, gone: 0, ns: 0, failed: 0, native: 0, slow: 0 }; unsafe { S.as_ref().map_or(&NONE, |s| &s.st) } }
/// Bytes of modules; what the browser makes of them is several times as much
pub fn held() -> usize { stats().bytes }
pub fn report() -> String { let s = stats(); format!("{} units of {} instructions in {} bytes, made in {} ms; {} thrown away, {} not made; the interpreter does {} of {} instructions", s.units, s.insns, s.bytes, s.ns / 1_000_000, s.gone, s.failed, s.slow, s.slow + s.native) }
/// The code in this range may be another one now.
#[allow(static_mut_refs)]
pub fn invalidate(a: u64, len: u64) {
    let Some(s) = (unsafe { S.as_mut() }) else { return };
    let end = a.saturating_add(len);
    let gone = |s: &mut State, at: u32, heads: &mut dyn Iterator<Item = u32>| for (way, h) in heads.enumerate() { if s.map.get(&h) == Some(&(at, way as u32)) { s.map.remove(&h); } s.near[(h >> 2) as usize & MASK] = [0; 3]; s.heat[(h >> 2) as usize & MASK] = 0; };
    let mut k = 0;
    while k < s.wait.len() {
        if (s.wait[k].lo >= end || s.wait[k].hi <= a) && !s.wait[k].knows.iter().any(|t| *t + 24 > a && *t < end) { k += 1; continue; }
        let g = s.wait.swap_remove(k);
        gone(s, 0, &mut g.heads.iter().map(|h| *h as u32));
    }
    let mut k = 0;
    while k < s.units.len() {
        if (s.units[k].lo >= end || s.units[k].hi <= a) && !s.units[k].knows.iter().any(|t| *t + 24 > a && *t < end) { k += 1; continue; }
        let u = s.units.swap_remove(k);
        gone(s, u.at, &mut u.heads.iter().copied());
        s.st.gone += 1;
    }
}
#[inline(always)]
fn find(s: &mut State, pc: u64) -> Option<(u32, u32)> {
    let e = &mut s.near[(pc >> 2) as usize & MASK];
    if e[0] as u64 == pc { return if e[1] != 0 { Some((e[1], e[2])) } else { None }; }
    if pc >> 32 != 0 { return None; }
    let r = s.map.get(&(pc as u32)).copied().filter(|r| r.0 != 0);
    *e = [pc as u32, r.map_or(0, |r| r.0), r.map_or(0, |r| r.1)];
    r
}
#[inline(always)]
fn enter(code: u32, c: &mut Cpu, way: u32) -> i32 { let f: extern "C" fn(*mut Cpu, u32) -> i32 = unsafe { std::mem::transmute(code as usize) }; f(c, way) }
/// Execute about `n` instructions: a unit ends only where it jumps back or calls.
pub fn run(c: &mut Cpu, n: u32) -> (Stop, u32) {
    if n < 256 { return c.interpret(n); }
    let s = s();
    c.left = n.min(i32::MAX as u32) as i32;
    c.halt = false;
    if !s.wait.is_empty() && unsafe { CLOCK }.map_or(true, |f| f() - s.since >= WAIT) { make(s); }
    let used = |c: &Cpu| (n as i64 - c.left as i64).max(0) as u32;
    loop {
        if c.left <= 0 { return (Stop::Budget, used(c)); }
        // whoever wants numbers rounded in another way gets that from the interpreter
        if c.fpcr & CARE == 0 {
            if let Some((code, way)) = find(s, c.pc) {
                match enter(code, c, way) {
                    INTERP => { let (st, k) = c.interpret(1); c.left -= k as i32; if st != Stop::Budget { return (st, used(c)); } }
                    STOP => { c.halt = false; if let Some(st) = c.stop.take() { if matches!(st, Stop::Undef(_) | Stop::Fault(_) | Stop::Brk(_)) { c.pc -= 4; } return (st, used(c)); } }
                    _ => {}
                }
                continue;
            }
            let h = &mut s.heat[(c.pc >> 2) as usize & MASK];
            *h = h.saturating_add(1);
            // (once: what cannot be translated is not tried again, and what waits for its module is not made twice)
            if *h >= HOT << (s.st.bytes / STEP).min(3) && *h != u16::MAX { *h = u16::MAX; let pc = c.pc; if pc >> 32 == 0 && s.st.gone <= GONE && !s.map.contains_key(&(pc as u32)) { translate(s, c, pc); } }
        }
        let (st, k) = c.walk(c.left as u32);
        c.left -= k as i32;
        if st != Stop::Budget { return (st, used(c)); }
    }
}
/// For tests: a unit from here, now
pub fn force(c: &Cpu, root: u64) -> bool { let s = s(); translate(s, c, root); let n = s.st.units; make(s); s.st.units > n }
/// A unit that begins at `root`: it waits for others, so that one module holds them all.
fn translate(s: &mut State, c: &Cpu, root: u64) {
    if unsafe { MAKE }.is_none() { return; }
    let t = unsafe { CLOCK }.map_or(0, |f| f());
    let Some(g) = Gen::unit(c, root, &s.map) else { s.st.failed += 1; return };
    for (k, h) in g.heads.iter().enumerate() { s.map.insert(*h as u32, (0, k as u32)); s.near[(*h >> 2) as usize & MASK] = [0; 3]; }
    if s.wait.is_empty() { s.since = t; }
    s.wait.push(g);
    s.st.ns += unsafe { CLOCK }.map_or(0, |f| f()) - t;
    if s.wait.len() >= BATCH || s.wait.iter().map(|g| g.o.len()).sum::<usize>() >= BYTES { make(s); }
}
/// The module of the units that wait, and where their functions are.
fn make(s: &mut State) {
    let t = unsafe { CLOCK }.map_or(0, |f| f());
    let wait = std::mem::take(&mut s.wait);
    if wait.is_empty() { return; }
    let module = module(&wait);
    let at = unsafe { MAKE }.map_or(0, |f| f(&module));
    s.st.ns += unsafe { CLOCK }.map_or(0, |f| f()) - t;
    s.st.bytes += module.len();
    for (n, g) in wait.into_iter().enumerate() {
        let code = at + n as u32;
        for (k, h) in g.heads.iter().enumerate() {
            if s.map.get(&(*h as u32)) != Some(&(0, k as u32)) { continue; }
            if at == 0 { s.map.remove(&(*h as u32)); } else { s.map.insert(*h as u32, (code, k as u32)); s.near[(*h >> 2) as usize & MASK] = [*h as u32, code, k as u32]; }
        }
        if at == 0 { s.st.failed += 1; continue; }
        s.st.units += 1;
        s.st.insns += g.seen.len();
        s.st.native += g.own.0;
        s.st.slow += g.own.1;
        s.units.push(Unit { lo: g.lo, hi: g.hi, at: code, heads: g.heads.iter().map(|h| *h as u32).collect(), knows: g.knows.into() });
    }
}

// ---- what units call ----
/// The interpreter does an instruction. Not 0: the unit has to end
#[no_mangle]
pub unsafe extern "C" fn wj_a_one(c: *mut Cpu, i: u32, next: u32) -> i32 {
    let c = &mut *c;
    c.pc = next as u64;
    table()[(i >> 21) as usize](c, i);
    (c.stop.is_some() || c.halt || c.pc != next as u64) as i32
}
/// A call: units, one after the other, until one returns to `ret` (-1). Otherwise the one who called ends the way the last one did.
#[no_mangle]
pub unsafe extern "C" fn wj_a_call(c: *mut Cpu, ret: u32) -> i32 {
    let (c, s) = (&mut *c, s());
    if s.depth >= DEEP { return NEXT; }
    s.depth += 1;
    let r = loop {
        if c.left <= 0 { break NEXT; }
        let Some((code, way)) = find(s, c.pc) else { break NEXT };
        let r = enter(code, c, way);
        if r != NEXT { break r; }
        if c.pc == ret as u64 { break -1; }
    };
    s.depth -= 1;
    r
}
pub const SUB: u32 = 1;
pub const ADD: u32 = 3;
pub const LOGIC: u32 = 5;
pub const FCMP: u32 = 7;
/// The flags that a comparison leaves: `k` says which one it was, with 1 more for 32 bits
#[no_mangle]
pub unsafe extern "C" fn wj_a_flags(c: *mut Cpu, a: u64, b: u64, k: u32) {
    let c = &mut *c;
    match k { 1 | 2 => { c.addc(a, !b, 1, k == 1, true); } 3 | 4 => { c.addc(a, b, 0, k == 3, true); } 5 | 6 => c.logic_flags(a, k == 5), _ => c.set_nzcv(fpu::cmp(true, a, b, 0) << 28) }
}
/// a * b + c, rounded once
#[no_mangle]
pub extern "C" fn wj_a_fma(a: f64, b: f64, c: f64) -> f64 { a.mul_add(b, c) }
/// The upper half of a product
#[no_mangle]
pub extern "C" fn wj_a_mulh(a: u64, b: u64, signed: u32) -> u64 { if signed != 0 { ((a as i64 as i128 * b as i64 as i128) >> 64) as u64 } else { ((a as u128 * b as u128) >> 64) as u64 } }

// ---- WebAssembly ----
const I32: u8 = 0x7f;
const I64: u8 = 0x7e;
const F32: u8 = 0x7d;
const F64: u8 = 0x7c;
const V128: u8 = 0x7b;
/// Functions that come with the module
const ONE: u32 = 0;
const CALL: u32 = 1;
const FLAGS: u32 = 2;
const MULH: u32 = 3;
const FMA: u32 = 4;
fn module(units: &[Gen]) -> Vec<u8> {
    let mut o = b"\0asm\x01\0\0\0".to_vec();
    let mut sec = |id: u8, b: Vec<u8>| { o.push(id); leb(&mut o, b.len() as u32); o.extend(b); };
    sec(1, vec![5, 0x60, 2, I32, I32, 1, I32, 0x60, 3, I32, I32, I32, 1, I32, 0x60, 4, I32, I64, I64, I32, 0, 0x60, 3, I64, I64, I32, 1, I64, 0x60, 3, F64, F64, F64, 1, F64]);
    let mut b = vec![6, 1, b'e', 1, b'm', 2, 0, 1];
    for (n, t) in [("a_one", 1), ("a_call", 0), ("a_flags", 2), ("a_mulh", 3), ("a_fma", 4)] { b.extend([1, b'e', n.len() as u8]); b.extend(n.as_bytes()); b.extend([0, t]); }
    sec(2, b);
    let n = units.len() as u8;
    sec(3, std::iter::once(n).chain((0..n).map(|_| 0)).collect());
    // the page puts them into the table in this order
    sec(7, std::iter::once(n).chain((0..n).flat_map(|k| [2, b'a' + k / 26, b'a' + k % 26, 0, 5 + k])).collect());
    let mut b = vec![n];
    for g in units { leb(&mut b, g.o.len() as u32); b.extend(&g.o); }
    sec(10, b);
    o
}
// the locals: the processor and the piece to begin with; registers, 31 is the stack pointer; the numbers of the last comparison; for the moment; where memory ends
const CPU: u32 = 0;
const WAY: u32 = 1;
const X: u32 = 2;
const FA: u32 = 34;
const FB: u32 = 35;
const TA: u32 = 36;
const TB: u32 = 37;
const TC: u32 = 38;
const LIM: u32 = 39;
// which comparison that was, 0: the flags are in `Cpu`; what is left of the slice; why it ends, with the instructions of the block that were done above that
const FK: u32 = 40;
const LEFT: u32 = 41;
const R: u32 = 42;
const T0: u32 = 43;
const T1: u32 = 44;
const D0: u32 = 45;
const S0: u32 = 47;
const V: u32 = 49;
const VT: u32 = 81;
const VU: u32 = 82;
const VW: u32 = 83;
const VX: u32 = 84;
const LOCALS: [(u8, u8); 5] = [(38, I64), (5, I32), (2, F64), (2, F32), (36, V128)];
const OX: u32 = offset_of!(Cpu, x) as u32;
const OSP: u32 = offset_of!(Cpu, sp) as u32;
const OV: u32 = offset_of!(Cpu, v) as u32;
const OPC: u32 = offset_of!(Cpu, pc) as u32;
const ON: u32 = offset_of!(Cpu, n) as u32;
const OLEFT: u32 = offset_of!(Cpu, left) as u32;
const OTP: u32 = offset_of!(Cpu, tpidr) as u32;
const _: () = assert!(offset_of!(Cpu, z) == offset_of!(Cpu, n) + 1 && offset_of!(Cpu, c) == offset_of!(Cpu, n) + 2 && offset_of!(Cpu, vf) == offset_of!(Cpu, n) + 3);

/// What is known about the flags where code is being made: nothing; they are in `Cpu`; they are those of this comparison
#[derive(Clone, Copy, PartialEq)]
enum Fl { Unknown, Mem, Lazy(u32) }
pub(super) struct Gen { pub o: Vec<u8>, pub heads: Vec<u64>, pub seen: HashSet<u64>, at: usize, /* blocks and ifs that are open within the piece */ nest: u32, /* vectors that `Cpu` does not have yet */ late: u32, /* the piece is a loop of its own */ round: bool, fl: Fl, saved: Vec<Fl>, /* instructions with code of their own, and the others */ own: (u32, u32), /* instructions of the block before this one */ done: i32, pc: u64, /* registers that are read */ ux: u32, uv: u32, /* where the piece ends at the latest; instructions that were done together with the one before */ end: u64, extra: u32, /* where memory ends */ top: u64, knows: Vec<u64>, /* from where to where its instructions are */ lo: u64, hi: u64 }

impl Gen {
    fn unit(c: &Cpu, root: u64, there: &HashMap<u32, (u32, u32)>) -> Option<Gen> {
        let mut g = Gen { o: vec![], heads: vec![], seen: HashSet::new(), at: 0, nest: 0, late: 0, round: false, fl: Fl::Unknown, saved: vec![], own: (0, 0), done: 0, pc: 0, ux: 0, uv: 0, end: 0, extra: 0, top: (core::arch::wasm32::memory_size(0) as u64) << 16, knows: vec![], lo: 0, hi: 0 };
        g.look(c, root, there);
        if g.heads.is_empty() { return None; }
        (g.lo, g.hi) = (*g.seen.iter().min().unwrap(), *g.seen.iter().max().unwrap() + 4);
        g.body();
        Some(g)
    }
    /// Where pieces begin, and which instructions belong to the unit
    fn look(&mut self, c: &Cpu, root: u64, there: &HashMap<u32, (u32, u32)>) {
        // where another unit has a piece already, this one ends: so every block is translated once
        let other = |pc: u64| pc != root && there.contains_key(&(pc as u32));
        let (lo, hi) = (root.saturating_sub(WINDOW), root + WINDOW);
        let (mut work, mut heads) = (vec![root], HashSet::from([root]));
        while let Some(h) = work.pop() {
            let mut pc = h;
            loop {
                if self.seen.len() >= MAXI || pc & 3 != 0 || !c.plain(pc) || !c.plain(pc + 4) || other(pc) || !self.seen.insert(pc) { break; }
                let i = unsafe { *(pc as usize as *const u32) };
                let mut add = |t: u64| if t >= lo && t < hi && heads.len() < MAXH && !other(t) && heads.insert(t) { work.push(t); };
                match info(i, pc).k {
                    // (behind these the interpreter stops, and looks for the next block)
                    K::Op => { if i >> 26 & 7 == 5 && i >> 22 != 0x354 { add(pc + 4); break; } pc += 4; continue; }
                    K::Jump(t) => add(t),
                    K::Cond(t) => { add(t); add(pc + 4); }
                    K::Call(_) => add(pc + 4),
                    // (what comes behind something that only the interpreter knows may be no code at all: whoever gets there finds a unit of its own)
                    K::Ind | K::Stop => {}
                }
                break;
            }
        }
        self.heads = heads.into_iter().filter(|h| self.seen.contains(h)).collect();
        self.heads.sort_unstable();
    }

    // ---- small things ----
    pub(super) fn b(&mut self, l: &[u8]) { self.o.extend_from_slice(l); }
    pub(super) fn get(&mut self, l: u32) { self.o.push(0x20); leb(&mut self.o, l); }
    pub(super) fn set(&mut self, l: u32) { self.o.push(0x21); leb(&mut self.o, l); }
    pub(super) fn tee(&mut self, l: u32) { self.o.push(0x22); leb(&mut self.o, l); }
    pub(super) fn int(&mut self, v: i32) { self.o.push(0x41); sleb(&mut self.o, v as i64); }
    pub(super) fn long(&mut self, v: i64) { self.o.push(0x42); sleb(&mut self.o, v); }
    /// Read or write at an address and this far behind it
    pub(super) fn mem(&mut self, op: u8, off: u32) { self.b(&[op, 0]); leb(&mut self.o, off); }
    /// An instruction for vectors
    pub(super) fn simd(&mut self, op: u32) { self.o.push(0xfd); leb(&mut self.o, op); }
    pub(super) fn vmem(&mut self, op: u32, off: u32) { self.simd(op); self.o.push(0); leb(&mut self.o, off); }
    fn call(&mut self, f: u32) { self.o.push(0x10); leb(&mut self.o, f); }
    fn br(&mut self, l: u32) { self.o.push(0x0c); leb(&mut self.o, l); }
    /// An `if`. What is found out about the flags within is not known behind it
    fn open(&mut self) { self.b(&[0x04, 0x40]); self.nest += 1; self.saved.push(self.fl); }
    fn end(&mut self) { self.o.push(0x0b); self.nest -= 1; if self.saved.pop() != Some(self.fl) { self.fl = Fl::Unknown; } }
    /// A register, where 31 is zero, or the stack pointer
    pub(super) fn x(&mut self, r: usize) { if r == 31 { self.long(0) } else { self.sp(r) } }
    pub(super) fn sp(&mut self, r: usize) { self.ux |= 1 << r; self.get(X + r as u32); }
    /// The number on the stack goes into a register (31: the stack pointer), and into `Cpu`
    pub(super) fn put(&mut self, r: usize) { let l = X + r as u32; self.set(l); self.get(CPU); self.get(l); self.mem(0x37, if r == 31 { OSP } else { OX + 8 * r as u32 }); }
    /// The same, where 31 is nobody
    pub(super) fn wz(&mut self, r: usize) { if r == 31 { self.o.push(0x1a) } else { self.put(r) } }
    pub(super) fn v(&mut self, r: usize) { self.uv |= 1 << r; self.get(V + r as u32); }
    /// `Cpu` gets it later: at the end of the block, or where one leaves it
    pub(super) fn putv(&mut self, r: usize) { self.set(V + r as u32); self.late |= 1 << r; }
    fn spill(&mut self) { for r in 0..32 { if self.late >> r & 1 != 0 { self.get(CPU); self.get(V + r); self.vmem(11, OV + 16 * r); } } }
    fn flush(&mut self) { self.spill(); self.late = 0; }
    fn load_x(&mut self, r: usize) { self.get(CPU); self.mem(0x29, if r == 31 { OSP } else { OX + 8 * r as u32 }); self.set(X + r as u32); }
    fn load_v(&mut self, r: usize) { self.get(CPU); self.vmem(0, OV + 16 * r as u32); self.set(V + r as u32); }
    /// The lower half of the number on the stack
    fn low(&mut self) { self.b(&[0xa7, 0xad]); }
    pub(super) fn zero(&mut self) { self.simd(12); self.o.extend([0; 16]); }

    // ---- ways out ----
    fn pc_is(&mut self, pc: u64) { self.get(CPU); self.long(pc as i64); self.mem(0x37, OPC); }
    /// The unit ends; `k` instructions of this block are done
    fn leave(&mut self, why: i32, k: i32) { self.spill(); self.int(why | k << 2); self.set(R); let l = (self.heads.len() - self.at) as u32 + 1 + self.nest; self.br(l); }
    /// The interpreter shall do this instruction, and whatever comes of it
    pub(super) fn bail(&mut self) { let (pc, k) = (self.pc, self.done); self.pc_is(pc); self.leave(INTERP, k); }
    /// With a condition on the stack
    pub(super) fn bail_if(&mut self) { self.open(); self.bail(); self.end(); }
    fn charge(&mut self, k: i32) { self.get(LEFT); self.int(k); self.b(&[0x6b]); self.set(LEFT); }
    /// On to a piece: forward by leaving blocks, back round the loop if there is time left; to somewhere else by way of whoever called
    fn jump(&mut self, to: u64) {
        let n = self.heads.len();
        match self.heads.binary_search(&to) {
            Ok(j) if j > self.at => self.br((j - self.at - 1) as u32 + self.nest),
            Ok(j) => {
                self.get(LEFT); self.int(0); self.b(&[0x4c]); self.open(); self.pc_is(to); self.leave(NEXT, 0); self.end();
                if j == self.at && self.round { let l = self.nest - 1; return self.br(l); }
                self.int(j as i32); self.set(WAY); self.br((n - 1 - self.at) as u32 + self.nest);
            }
            Err(_) => { self.pc_is(to); self.leave(NEXT, 0); }
        }
    }
    /// The same, when registers may be others now. `pc` is right already
    fn resume(&mut self, to: u64) {
        match self.heads.binary_search(&to) { Ok(j) => { self.int(j as i32); self.set(WAY); self.br((self.heads.len() - self.at) as u32 + self.nest); } Err(_) => self.leave(NEXT, 0) }
    }

    // ---- flags ----
    /// The flags go to `Cpu`.
    fn settle(&mut self) {
        if self.fl == Fl::Mem { return; }
        let sure = self.fl != Fl::Unknown;
        if !sure { self.get(FK); self.b(&[0x04, 0x40]); }
        self.get(CPU); self.get(FA); self.get(FB); self.get(FK); self.call(FLAGS); self.int(0); self.set(FK);
        if !sure { self.o.push(0x0b); }
        self.fl = Fl::Mem;
    }
    /// FA and FB hold what was compared
    pub(super) fn lazy(&mut self, k: u32) { self.int(k as i32); self.set(FK); self.fl = Fl::Lazy(k); }
    /// A condition, from what was compared. false: not this way
    fn fused(&mut self, k: u32, c: u32) -> bool {
        let sf = k & 1 != 0;
        let (cmp, ar) = (|o: u8| if sf { o } else { o - 0x0b }, |o: u8| if sf { o } else { o - 0x12 });
        let a = |g: &mut Gen| { g.get(FA); if !sf { g.o.push(0xa7); } };
        let ab = |g: &mut Gen| { a(g); g.get(FB); if !sf { g.o.push(0xa7); } };
        let nil = |g: &mut Gen| if sf { g.long(0) } else { g.int(0) };
        match (k - 1 & !1, c) {
            (0, 0 | 1 | 4 | 5 | 6) => { ab(self); self.o.push(cmp([0x51, 0x5a, 0, 0, 0x56, 0x59, 0x55][c as usize])); }
            (0, 2) => { ab(self); self.o.push(ar(0x7d)); nil(self); self.o.push(cmp(0x53)); }
            (2, 0) => { ab(self); self.b(&[ar(0x7c), cmp(0x50)]); }
            (2, 1) => { ab(self); self.o.push(ar(0x7c)); a(self); self.o.push(cmp(0x54)); }
            (2, 2) => { ab(self); self.o.push(ar(0x7c)); nil(self); self.o.push(cmp(0x53)); }
            (4, 0) => { a(self); self.o.push(cmp(0x50)); }
            (4, 2 | 5 | 6) => { a(self); nil(self); self.o.push(cmp([0, 0, 0x53, 0, 0, 0x59, 0x55][c as usize])); }
            (4, 1 | 3 | 4) => self.int(0),
            (6, 0 | 1 | 2 | 4 | 5 | 6) => { self.get(FA); self.o.push(0xbf); self.get(FB); self.o.push(0xbf); self.b([&[0x61][..], &[0x63, 0x45], &[0x63], &[], &[0x65, 0x45], &[0x66], &[0x64]][c as usize]); }
            _ => return false,
        }
        true
    }
    /// Is the condition true? Leaves 0 or 1
    pub(super) fn cond(&mut self, c: u32) {
        if c >> 1 == 7 { return self.int(1); }
        if let Fl::Lazy(k) = self.fl { if self.fused(k, c >> 1) { if c & 1 != 0 { self.o.push(0x45); } return; } }
        self.settle();
        let f = |g: &mut Gen, o: u32| { g.get(CPU); g.mem(0x2d, ON + o); };
        match c >> 1 { 0 => f(self, 1), 1 => f(self, 2), 2 => f(self, 0), 3 => f(self, 3), 4 => { f(self, 2); f(self, 1); self.b(&[0x45, 0x71]); } 5 => { f(self, 0); f(self, 3); self.o.push(0x46); } _ => { f(self, 0); f(self, 3); self.o.push(0x46); f(self, 1); self.b(&[0x45, 0x71]); } }
        if c & 1 != 0 { self.o.push(0x45); }
    }
    /// If the condition on the stack holds, the flags are those of the comparison of what `ab` leaves, otherwise `nzcv`
    fn compare_if(&mut self, k: u32, nzcv: u32, ab: impl FnOnce(&mut Gen)) {
        self.b(&[0x04, 0x40]);
        ab(self); self.set(FB); self.set(FA); self.int(k as i32); self.set(FK);
        self.o.push(0x05);
        self.get(CPU); self.int((nzcv >> 3 & 1 | (nzcv >> 2 & 1) << 8 | (nzcv >> 1 & 1) << 16 | (nzcv & 1) << 24) as i32); self.mem(0x36, ON); self.int(0); self.set(FK);
        self.o.push(0x0b);
        self.fl = Fl::Unknown;
    }

    // ---- the way through ----
    fn body(&mut self) {
        let n = self.heads.len();
        for k in 0..n {
            self.o.push(0x0b);
            let (head, end) = (self.heads[k], self.heads.get(k + 1).copied().unwrap_or(u64::MAX));
            // does it jump to its own beginning?
            let mut p = head;
            self.round = loop {
                if p >= end || !self.seen.contains(&p) { break false; }
                match info(unsafe { *(p as usize as *const u32) }, p).k { K::Op => p += 4, K::Jump(t) | K::Cond(t) => break t == head, _ => break false }
            };
            (self.at, self.nest, self.fl, self.done, self.pc) = (k, self.round as u32, Fl::Unknown, 0, head);
            if self.round { self.b(&[0x03, 0x40]); }
            self.end = end;
            while self.insn(end) { let k = 1 + std::mem::take(&mut self.extra); self.own.0 += k - 1; self.done += k as i32; self.pc += 4 * k as u64; }
            if self.round { self.o.push(0x0b); }
        }
        self.b(&[0x00, 0x0b, 0x00, 0x0b, 0x00, 0x0b]);
        // the flags go to `Cpu`, and the time that was used
        self.get(FK); self.b(&[0x04, 0x40]); self.get(CPU); self.get(FA); self.get(FB); self.get(FK); self.call(FLAGS); self.o.push(0x0b);
        self.get(CPU); self.get(LEFT); self.get(R); self.b(&[0x41, 2, 0x76, 0x6b]); self.mem(0x36, OLEFT);
        self.get(R); self.b(&[0x41, 3, 0x71, 0x0b]);
        // in front of all that: memory ends here; registers are read, again after everything that may have changed them
        let body = std::mem::take(&mut self.o);
        self.o.push(LOCALS.len() as u8);
        for (k, t) in LOCALS { self.b(&[k, t]); }
        self.b(&[0x3f, 0, 0xad, 0x42, 16, 0x86]); self.long((LOW + 64) as i64); self.o.push(0x7d); self.set(LIM);
        self.b(&[0x02, 0x40, 0x03, 0x40]);
        for r in 0..32 { if self.ux >> r & 1 != 0 { self.load_x(r); } if self.uv >> r & 1 != 0 { self.load_v(r); } }
        self.get(CPU); self.mem(0x28, OLEFT); self.set(LEFT);
        self.b(&[0x03, 0x40]);
        for _ in 0..n { self.b(&[0x02, 0x40]); }
        self.get(WAY);
        self.o.push(0x0e);
        leb(&mut self.o, n as u32 - 1);
        for k in 0..n { leb(&mut self.o, k as u32); }
        self.o.extend(body);
    }
    /// One instruction. false: the piece ends with it, or before it
    fn insn(&mut self, end: u64) -> bool {
        let (pc, k) = (self.pc, self.done);
        // on into the next piece, or out of the unit
        if pc >= end { self.flush(); self.charge(k); return false; }
        if !self.seen.contains(&pc) { self.flush(); self.charge(k); self.pc_is(pc); self.leave(NEXT, 0); return false; }
        let i = unsafe { *(pc as usize as *const u32) };
        let f = info(i, pc);
        let (n, next) = (rn(i), pc + 4);
        if !matches!(f.k, K::Op) { self.flush(); }
        match f.k {
            K::Op => {
                let was = (self.o.len(), self.nest, self.fl, self.saved.len(), self.late);
                if !f.slow && self.native(i) { self.own.0 += 1; return true; }
                self.own.1 += 1;
                self.o.truncate(was.0);
                (self.nest, self.fl) = (was.1, was.2);
                self.saved.truncate(was.3);
                self.late = was.4;
                self.flush();
                // the interpreter does it, and the registers that it writes are read again
                if f.fr | f.fw != 0 { self.settle(); }
                self.get(CPU); self.int(i as i32); self.int(next as i32); self.call(ONE);
                self.open(); self.leave(STOP, k + 1); self.end();
                // (the interpreter reads a lane into every register that such an instruction names, also where no processor would)
                let vw = if i & 0xbe00_0000 == 0x0c00_0000 { f.vw | f.vr } else { f.vw };
                for r in 0..32 { if f.w >> r & 1 != 0 { self.load_x(r); } if vw >> r & 1 != 0 { self.load_v(r); } }
                // (behind these the interpreter stops, so here a piece begins)
                if i >> 26 & 7 == 5 && i >> 22 != 0x354 { self.charge(k + 1); self.jump(next); return false; }
                return true;
            }
            K::Jump(t) => { self.charge(k + 1); self.jump(t); }
            K::Cond(t) => {
                self.charge(k + 1);
                let t0 = rd(i);
                match i >> 24 & 0x7f {
                    0x54 => self.cond(i & 15),
                    0x34 | 0x35 => { self.x(t0); if i >> 31 == 0 { self.o.push(0xa7); } self.o.push(if i >> 31 == 0 { 0x45 } else { 0x50 }); if i >> 24 & 1 != 0 { self.o.push(0x45); } }
                    _ => { self.x(t0); self.long((i >> 31 << 5 | i >> 19 & 31) as i64); self.b(&[0x88, 0xa7, 0x41, 1, 0x71]); if i >> 24 & 1 == 0 { self.o.push(0x45); } }
                }
                self.open(); self.jump(t); self.end();
                self.jump(next);
            }
            // a function of ours that needs nothing but registers and memory (cpu.rs, `leaf`): it is called on the spot, and its `ret` is done with that
            K::Call(Some(t)) if self.leaf(t).is_some() => {
                let hlt = self.leaf(t).unwrap();
                self.knows.push(t);
                self.long(next as i64); self.put(30);
                self.get(CPU); self.int(hlt as i32); self.int(t as i32 + 4); self.call(ONE);
                self.open(); self.leave(STOP, k + 2); self.end();
                self.load_x(0);
                self.charge(2);
                self.own.0 += 1;
                return true;
            }
            // by way of the few instructions that lead into another library: they are done with it, and the unit they would be is left out
            K::Call(Some(t)) if self.plt(t).is_some() => {
                let (slot, x16, len) = self.plt(t).unwrap();
                self.knows.push(t);
                self.long(next as i64); self.put(30);
                self.int(slot as i32); self.mem(0x29, 0); self.put(17);
                self.long(x16 as i64); self.put(16);
                // where that leads now: if it is still the function of ours that is done at once, so it is
                let to = unsafe { *(slot as usize as *const u64) };
                if let Some(hlt) = self.leaf(to) {
                    self.knows.push(to);
                    self.x(17); self.long(to as i64); self.o.push(0x52);
                    self.open(); self.x(17); self.set(TA); self.outside(k + 1 + len, None, next); self.end();
                    self.get(CPU); self.int(hlt as i32); self.int(to as i32 + 4); self.call(ONE);
                    self.open(); self.leave(STOP, k + 2 + len); self.end();
                    self.load_x(0);
                    self.charge(2 + len);
                    self.own.0 += 1;
                    return true;
                }
                self.x(17); self.set(TA);
                self.outside(k + 1 + len, None, next);
            }
            K::Call(t) => {
                if let None = t { self.x(n); self.set(TA); }
                self.long(next as i64); self.put(30);
                self.outside(k + 1, t, next);
            }
            K::Ind => {
                self.charge(k + 1);
                self.get(CPU); self.x(if i >> 21 & 15 == 2 && i >> 10 & 63 != 0 { 30 } else { n }); self.mem(0x37, OPC);
                self.leave(NEXT, 0);
            }
            K::Stop => {
                self.charge(k + 1);
                self.settle();
                self.get(CPU); self.int(i as i32); self.int(next as i32); self.call(ONE);
                self.open(); self.leave(STOP, 0); self.end();
                self.resume(next);
            }
        }
        false
    }

    /// Is this one of our functions that are done at once: the instruction that calls it, if a `ret` follows
    fn leaf(&self, t: u64) -> Option<u32> {
        if t & 3 != 0 || t < LOW || t + 8 >= self.top { return None; }
        let w = unsafe { *(t as usize as *const [u32; 2]) };
        if w[0] >> 21 == 0x6a2 && w[0] & 31 == 0 && w[1] == 0xd65f_03c0 && leaf((w[0] >> 5) as u16).is_some() { Some(w[0]) } else { None }
    }

    /// Call what is at `t`, or where TA says, and go on at `next` when it returns there; `k` instructions of the block are done with that.
    fn outside(&mut self, k: i32, t: Option<u64>, next: u64) {
        self.charge(k);
        self.settle();
        match t { Some(t) => self.pc_is(t), None => { self.get(CPU); self.get(TA); self.mem(0x37, OPC); } }
        self.get(CPU); self.get(LEFT); self.mem(0x36, OLEFT);
        self.get(CPU); self.int(next as i32); self.call(CALL); self.set(R);
        self.get(CPU); self.mem(0x28, OLEFT); self.set(LEFT);
        // it did not come back here: this one ends in the same way
        self.get(R); self.int(-1); self.o.push(0x47); self.open(); let l = (self.heads.len() - self.at) as u32 + 1 + self.nest; self.br(l); self.end();
        self.resume(next);
    }
    /// The instructions that lead into another library (ADRP, LDR, ADD and BR over x16 and x17, perhaps behind BTI): where the address is that they
    /// read, what they leave in x16, and how many they are
    fn plt(&self, t: u64) -> Option<(u64, u64, i32)> {
        if t & 3 != 0 || t < LOW || t + 24 >= self.top { return None; }
        let w = unsafe { *(t as usize as *const [u32; 5]) };
        let skip = (w[0] == 0xd503_245f) as usize;
        let (a, l, d, b) = (w[skip], w[skip + 1], w[skip + 2], w[skip + 3]);
        if a & 0x9f00_001f != 0x9000_0010 || l & 0xffc0_03ff != 0xf940_0211 || d & 0xffc0_03ff != 0x9100_0210 || b != 0xd61f_0220 { return None; }
        let page = (t + 4 * skip as u64 & !0xfff).wrapping_add(sext(((a >> 5 & 0x7ffff) << 2 | a >> 29 & 3) as u64, 21) << 12);
        let slot = page.wrapping_add(((l >> 10 & 0xfff) as u64) << 3);
        if slot < LOW || slot + 8 >= self.top { return None; }
        Some((slot, page.wrapping_add((d >> 10 & 0xfff) as u64), 4 + skip as i32))
    }

    // ---- instructions ----
    /// Code for an instruction that goes on with the next one. false: there is none, the interpreter does it
    fn native(&mut self, i: u32) -> bool {
        let (d, n, sf) = (rd(i), rn(i), i >> 31 != 0);
        match i >> 25 & 15 {
            8 | 9 => match i >> 23 & 7 {
                0 | 1 => { let imm = sext(((i >> 5 & 0x7ffff) << 2 | i >> 29 & 3) as u64, 21); self.long(if sf { (self.pc & !0xfff).wrapping_add(imm << 12) } else { self.pc.wrapping_add(imm) } as i64); self.wz(d); }
                2 => {
                    let imm = ((i >> 10 & 0xfff) as u64) << if i >> 22 & 1 != 0 { 12 } else { 0 };
                    self.sp(n); self.long(imm as i64);
                    self.arith(i >> 30 & 1 != 0, i >> 29 & 1 != 0, sf, d, true);
                }
                4 => {
                    let Some(m) = bitmask(i >> 22 & 1, i >> 16 & 63, i >> 10 & 63) else { return false };
                    let op = i >> 29 & 3;
                    self.x(n); self.long(m as i64); self.o.push([0x83, 0x84, 0x85, 0x83][op as usize]);
                    if !sf { self.low(); }
                    if op == 3 { self.logic(sf); self.wz(d); } else { self.put(d); }
                }
                5 => {
                    let sh = (i >> 21 & 3) * 16;
                    let v = ((i >> 5 & 0xffff) as u64) << sh;
                    let cut = |v: u64| if sf { v } else { v as u32 as u64 } as i64;
                    match i >> 29 & 3 { 0 => self.long(cut(!v)), 2 => self.long(cut(v)), 3 => { self.x(d); self.long(cut(!(0xffff << sh))); self.o.push(0x83); self.long(v as i64); self.o.push(0x84); } _ => return false }
                    self.wz(d);
                }
                6 => {
                    let (r, s, sz, op) = (i >> 16 & 63, i >> 10 & 63, if sf { 64 } else { 32 }, i >> 29 & 3);
                    // width of the field and where it goes
                    let (w, sh, at) = if s >= r { (s - r + 1, r, 0) } else { (s + 1, 0, sz - r) };
                    let m = if w == 64 { u64::MAX } else { (1u64 << w) - 1 };
                    if op == 1 { self.x(d); self.long(!(m << at) as i64); self.o.push(0x83); }
                    self.x(n);
                    if !sf { self.low(); }
                    if sh != 0 { self.long(sh as i64); self.o.push(0x88); }
                    match op { 0 => { self.long(64 - w as i64); self.o.push(0x86); self.long(64 - w as i64); self.o.push(0x87); } 1 | 2 => { self.long(m as i64); self.o.push(0x83); } _ => return false }
                    if at != 0 { self.long(at as i64); self.o.push(0x86); }
                    if op == 1 { self.o.push(0x84); }
                    if !sf { self.low(); }
                    self.wz(d);
                }
                7 => {
                    let (m, l) = (rm(i), i >> 10 & 63);
                    if sf { self.x(m); if l != 0 { self.long(l as i64); self.o.push(0x88); self.x(n); self.long(64 - l as i64); self.b(&[0x86, 0x84]); } }
                    else { self.x(n); self.long(32); self.o.push(0x86); self.x(m); self.low(); self.o.push(0x84); self.long((l & 31) as i64); self.o.push(0x88); self.low(); }
                    self.wz(d);
                }
                _ => return false,
            },
            10 | 11 => {
                // hints that do nothing here, and the thread's own pointer
                if i & 0xffff_f01f == 0xd503_201f { return true; }
                if i & !31 == 0xd53b_d040 { self.get(CPU); self.mem(0x29, OTP); self.wz(d); return true; }
                if i & !31 == 0xd51b_d040 { self.get(CPU); self.x(d); self.mem(0x37, OTP); return true; }
                return false;
            }
            4 | 6 | 12 | 14 => return self.memory(i),
            5 | 13 => return self.dpreg(i),
            7 | 15 => return self.fp(i),
            _ => return false,
        }
        true
    }
    /// Two numbers on the stack: their sum or their difference into d, with flags if `s`
    fn arith(&mut self, sub: bool, s: bool, sf: bool, d: usize, dsp: bool) {
        if s {
            self.set(FB); self.set(FA); self.lazy((if sub { SUB } else { ADD }) + !sf as u32);
            if d == 31 { return; }
            self.get(FA); self.get(FB);
        }
        self.o.push(if sub { 0x7d } else { 0x7c });
        if !sf { self.low(); }
        if dsp && !s { self.put(d) } else { self.wz(d) }
    }
    /// The flags of the result of AND on the stack, which stays there
    fn logic(&mut self, sf: bool) { self.tee(FA); self.lazy(LOGIC + !sf as u32); }
    /// A register, moved as an instruction says
    fn shifted(&mut self, m: usize, ty: u32, n: u32, sf: bool) {
        self.x(m);
        if n == 0 { return; }
        if sf { self.long(n as i64); self.o.push([0x86, 0x88, 0x87, 0x8a][ty as usize]); } else { self.o.push(0xa7); self.int(n as i32 & 31); self.b(&[[0x74, 0x76, 0x75, 0x78][ty as usize], 0xad]); }
    }
    fn extended(&mut self, m: usize, opt: u32, sh: u32) {
        self.x(m);
        match opt { 0 => { self.long(0xff); self.o.push(0x83); } 1 => { self.long(0xffff); self.o.push(0x83); } 2 => self.low(), 4 => self.o.push(0xc2), 5 => self.o.push(0xc3), 6 => self.o.push(0xc4), _ => {} }
        if sh != 0 { self.long(sh as i64); self.o.push(0x86); }
    }
    fn dpreg(&mut self, i: u32) -> bool {
        let (d, n, m, sf) = (rd(i), rn(i), rm(i), i >> 31 != 0);
        let ar = |o: u8| if sf { o } else { o - 0x12 };
        if i >> 28 & 1 == 0 {
            if i >> 24 & 1 == 0 {
                let op = i >> 29 & 3;
                self.x(n); self.shifted(m, i >> 22 & 3, i >> 10 & 63, sf);
                if i >> 21 & 1 != 0 { self.long(-1); self.o.push(0x85); }
                self.o.push([0x83, 0x84, 0x85, 0x83][op as usize]);
                if !sf { self.low(); }
                if op == 3 { self.logic(sf); }
                self.wz(d);
            } else if i >> 21 & 1 == 0 {
                self.x(n); self.shifted(m, i >> 22 & 3, i >> 10 & 63, sf);
                self.arith(i >> 30 & 1 != 0, i >> 29 & 1 != 0, sf, d, false);
            } else {
                self.sp(n); self.extended(m, i >> 13 & 7, i >> 10 & 7);
                self.arith(i >> 30 & 1 != 0, i >> 29 & 1 != 0, sf, d, true);
            }
            return true;
        }
        if i >> 24 & 1 != 0 {
            let (a, sub) = ((i >> 10 & 31) as usize, i >> 15 & 1 != 0);
            match i >> 21 & 7 {
                0 => { self.x(a); self.x(n); self.x(m); self.b(&[0x7e, if sub { 0x7d } else { 0x7c }]); if !sf { self.low(); } }
                1 => { self.x(a); self.x(n); self.o.push(0xc4); self.x(m); self.b(&[0xc4, 0x7e, if sub { 0x7d } else { 0x7c }]); }
                5 => { self.x(a); self.x(n); self.low(); self.x(m); self.low(); self.b(&[0x7e, if sub { 0x7d } else { 0x7c }]); }
                k => { self.x(n); self.x(m); self.int((k == 2) as i32); self.call(MULH); }
            }
            self.wz(d);
            return true;
        }
        match i >> 21 & 7 {
            2 => {
                let (c, k) = (i >> 12 & 15, (if i >> 30 & 1 != 0 { SUB } else { ADD }) + !sf as u32);
                self.cond(c);
                self.compare_if(k, i & 15, |g| { g.x(n); if i >> 11 & 1 != 0 { g.long((i >> 16 & 31) as i64) } else { g.x(m) } });
            }
            4 => {
                self.x(n); self.x(m);
                match (i >> 30 & 1, i >> 10 & 3) { (0, 0) => {} (0, _) => { self.long(1); self.o.push(0x7c); } (_, 0) => { self.long(-1); self.o.push(0x85); } _ => { self.set(TA); self.long(0); self.get(TA); self.o.push(0x7d); } }
                self.cond(i >> 12 & 15); self.o.push(0x1b);
                if !sf { self.low(); }
                self.wz(d);
            }
            6 if i >> 30 & 1 == 0 => {
                let op = i >> 10 & 63;
                let (ta, tb, t, nil): (u32, u32, u8, &[u8]) = if sf { (TA, TB, I64, &[0x42, 0]) } else { (T0, T1, I32, &[0x41, 0]) };
                self.x(n); if !sf { self.o.push(0xa7); } self.set(ta); self.x(m); if !sf { self.o.push(0xa7); } self.set(tb);
                match op {
                    // nothing can be divided by zero; the smallest number divided by -1 is itself
                    2 => { self.get(tb); self.b(&[if sf { 0x50 } else { 0x45 }, 0x04, t]); self.b(nil); self.o.push(0x05); self.get(ta); self.get(tb); self.b(&[ar(0x80), 0x0b]); }
                    3 => {
                        self.get(tb); self.b(&[if sf { 0x50 } else { 0x45 }, 0x04, t]); self.b(nil); self.o.push(0x05);
                        self.get(tb); self.b(if sf { &[0x42, 0x7f, 0x51] } else { &[0x41, 0x7f, 0x46] }); self.b(&[0x04, t]); self.b(nil); self.get(ta); self.o.push(ar(0x7d)); self.o.push(0x05); self.get(ta); self.get(tb); self.b(&[ar(0x7f), 0x0b, 0x0b]);
                    }
                    8..=11 => { self.get(ta); self.get(tb); self.o.push(ar([0x86, 0x88, 0x87, 0x8a][op as usize & 3])); }
                    _ => return false,
                }
                if !sf { self.o.push(0xad); }
                self.wz(d);
            }
            // RBIT and CLZ of it, which is how the lowest bit that is set is counted: nobody sees what is between the two
            6 if i >> 16 & 31 == 0 && i >> 10 & 63 == 0 && d != 31 && self.pc + 4 < self.end && self.seen.contains(&(self.pc + 4)) && unsafe { *((self.pc + 4) as usize as *const u32) } == 0x5ac0_1000 | i & 0x8000_0000 | (d as u32) << 5 | d as u32 => {
                self.x(n); if sf { self.o.push(0x7a); } else { self.b(&[0xa7, 0x68, 0xad]); } self.wz(d);
                self.extra = 1;
            }
            // bits and bytes the other way around: pairs of ever larger pieces change places
            6 if i >> 16 & 31 == 0 && i >> 10 & 63 < 4 => {
                let op = i >> 10 & 63;
                if op == 3 && !sf { return false; }
                self.x(n);
                for (k, m) in [0x5555_5555_5555_5555u64, 0x3333_3333_3333_3333, 0x0f0f_0f0f_0f0f_0f0f, 0x00ff_00ff_00ff_00ff, 0x0000_ffff_0000_ffff].into_iter().enumerate() {
                    if k < 3 && op != 0 || k == 4 && op == 1 { continue; }
                    self.tee(TA); self.long(1 << k); self.o.push(0x88); self.long(m as i64); self.o.push(0x83); self.get(TA); self.long(m as i64); self.o.push(0x83); self.long(1 << k); self.b(&[0x86, 0x84]);
                }
                if op == 0 || op == 3 { self.long(32); self.o.push(0x89); }
                if !sf { if op == 0 { self.long(32); self.o.push(0x88); } else { self.low(); } }
                self.wz(d);
            }
            6 if i >> 16 & 31 == 0 && i >> 10 & 63 == 4 => { self.x(n); if sf { self.o.push(0x79); } else { self.b(&[0xa7, 0x67, 0xad]); } self.wz(d); }
            _ => return false,
        }
        true
    }

    // ---- memory ----
    /// The address on the stack goes into TA, if something is there. Otherwise the interpreter does the instruction, which says what is wrong
    fn addr(&mut self) { self.tee(TA); self.long(LOW as i64); self.o.push(0x7d); self.get(LIM); self.o.push(0x5a); self.bail_if(); }
    fn here(&mut self) { self.get(TA); self.o.push(0xa7); }
    /// A register and memory at TA, `off` further: size and direction are in the same bits for all ways to say where
    fn access(&mut self, i: u32, t: usize, off: u32) -> bool {
        let s = (i >> 30) as usize;
        match i >> 22 & 3 {
            0 => { self.here(); self.x(t); self.mem([0x3c, 0x3d, 0x3e, 0x37][s], off); }
            1 => { self.here(); self.mem([0x31, 0x33, 0x35, 0x29][s], off); self.wz(t); }
            2 if s < 3 => { self.here(); self.mem([0x30, 0x32, 0x34][s], off); self.wz(t); }
            3 if s < 2 => { self.here(); self.mem([0x2c, 0x2e][s], off); self.o.push(0xad); self.wz(t); }
            _ => return false,
        }
        true
    }
    /// The same for the other registers; `s` is the size, 4 for all of it
    fn access_v(&mut self, s: u32, load: bool, t: usize, off: u32) {
        match (load, s) {
            (true, 0 | 1) => { self.zero(); self.here(); self.mem(if s == 0 { 0x2d } else { 0x2f }, off); self.simd(28); self.o.push(0); self.putv(t); }
            (true, _) => { self.here(); self.vmem([92, 93, 0][s as usize - 2], off); self.putv(t); }
            (_, 4) => { self.here(); self.v(t); self.vmem(11, off); }
            _ => { self.here(); self.v(t); self.simd([22, 25, 27, 29][s as usize]); self.o.push(0); self.mem([0x3a, 0x3b, 0x36, 0x37][s as usize], off); }
        }
    }
    fn one(&mut self, i: u32, t: usize) -> bool {
        if i >> 26 & 1 == 0 { return self.access(i, t, 0); }
        let (s, opc) = (i >> 30, i >> 22 & 3);
        if opc & 2 != 0 && s != 0 { return false; }
        self.access_v(if opc & 2 != 0 { 4 } else { s }, opc & 1 != 0, t, 0);
        true
    }
    fn memory(&mut self, i: u32) -> bool {
        let (t, n, m, v) = (rd(i), rn(i), rm(i), i >> 26 & 1 != 0);
        let scale = if v && i >> 23 & 1 != 0 { 4 } else { i >> 30 };
        match i >> 28 & 3 {
            0 if v => self.structs(i),
            // LDAR and STLR: nobody else runs meanwhile
            0 if !v && i >> 23 & 1 != 0 && i >> 21 & 1 == 0 => { self.sp(n); self.addr(); self.access(i & !(3 << 22) | (i >> 22 & 1) << 22, t, 0) }
            1 if i >> 24 & 1 == 0 => {
                self.long((self.pc.wrapping_add(sext((i >> 5 & 0x7ffff) as u64, 19) << 2)) as i64); self.addr();
                if v { if i >> 30 == 3 { return false; } self.access_v((i >> 30) + 2, true, t, 0); return true; }
                match i >> 30 { 0 => { self.here(); self.mem(0x35, 0); } 1 => { self.here(); self.mem(0x29, 0); } 2 => { self.here(); self.mem(0x34, 0); } _ => return false }
                self.wz(t);
                true
            }
            2 => {
                let (opc, load, mode, t2) = (i >> 30, i >> 22 & 1 != 0, i >> 23 & 3, (i >> 10 & 31) as usize);
                let s = if v { 2 + opc } else if opc == 2 { 3 } else { 2 };
                if s > 4 { return false; }
                let off = sext((i >> 15 & 0x7f) as u64, 7) << s;
                self.sp(n); if mode != 1 { self.long(off as i64); self.o.push(0x7c); } self.addr();
                let back = |g: &mut Gen| if mode & 1 != 0 { g.get(TA); if mode == 1 { g.long(off as i64); g.o.push(0x7c); } g.put(n); };
                if v { self.access_v(s, load, t, 0); self.access_v(s, load, t2, 1 << s); back(self); }
                else if load {
                    let op = if s == 3 { 0x29 } else if opc == 1 { 0x34 } else { 0x35 };
                    self.here(); self.mem(op, 0); self.set(TB); self.here(); self.mem(op, 1 << s); self.set(TC);
                    back(self);
                    self.get(TB); self.wz(t); self.get(TC); self.wz(t2);
                } else {
                    let op = if s == 3 { 0x37 } else { 0x3e };
                    self.here(); self.x(t); self.mem(op, 0); self.here(); self.x(t2); self.mem(op, 1 << s);
                    back(self);
                }
                true
            }
            3 if i >> 24 & 1 != 0 => { self.sp(n); self.long(((i >> 10 & 0xfff) as i64) << scale); self.o.push(0x7c); self.addr(); self.one(i, t) }
            3 if i >> 21 & 1 == 0 => {
                let (off, mode) = (sext((i >> 12 & 0x1ff) as u64, 9), i >> 10 & 3);
                self.sp(n); if mode != 1 { self.long(off as i64); self.o.push(0x7c); } self.addr();
                if !self.one(i, t) { return false; }
                if mode & 1 != 0 { self.get(TA); if mode == 1 { self.long(off as i64); self.o.push(0x7c); } self.put(n); }
                true
            }
            3 if i >> 10 & 3 == 2 => { self.sp(n); self.extended(m, i >> 13 & 7, if i >> 12 & 1 != 0 { scale } else { 0 }); self.o.push(0x7c); self.addr(); self.one(i, t) }
            _ => false,
        }
    }

    // ---- numbers with a point ----
    /// The lowest number of a register
    fn f(&mut self, r: usize, dbl: bool) { self.v(r); self.simd(if dbl { 33 } else { 31 }); self.o.push(0); }
    /// The number on the stack becomes register d, with nothing above it. With `check`, one that is none is for the interpreter: it knows which
    fn fput(&mut self, d: usize, dbl: bool, check: bool) {
        let (t, ne, rep) = if dbl { (D0, 0x62, 34) } else { (S0, 0x5c, 32) };
        self.set(t);
        if check { self.get(t); self.get(t); self.o.push(ne); self.bail_if(); }
        self.zero(); self.get(t); self.simd(rep); self.o.push(0); self.putv(d);
    }
    /// Two numbers to compare, as FA and FB want them
    fn fpair(&mut self, n: usize, m: Option<usize>, dbl: bool) {
        self.f(n, dbl); if !dbl { self.o.push(0xbb); } self.o.push(0xbd);
        match m { Some(m) => { self.f(m, dbl); if !dbl { self.o.push(0xbb); } self.o.push(0xbd); } None => self.long(0) }
    }
    /// a + n * m, rounded once. In single precision with doubles, whose product is exact: only a sum right in the middle between two numbers, or one
    /// too small for all its digits, would be rounded twice, and is for the interpreter.
    fn fma(&mut self, i: u32) -> bool {
        let (d, n, m, a, ty) = (rd(i), rn(i), rm(i), (i >> 10 & 31) as usize, i >> 22 & 3);
        if ty > 1 { return false; }
        let (dbl, o1, o0) = (ty == 1, i >> 21 & 1 != 0, i >> 15 & 1 != 0);
        if fused() {
            let neg = |g: &mut Gen, b: bool| if b { g.simd(if dbl { 237 } else { 225 }); };
            self.v(n); neg(self, o0 != o1); self.v(m); self.v(a); neg(self, o1);
            self.simd(if dbl { 0x107 } else { 0x105 }); self.simd(if dbl { 33 } else { 31 }); self.o.push(0); self.fput(d, dbl, true);
            return true;
        }
        self.f(n, dbl); if !dbl { self.o.push(0xbb); } if o0 != o1 { self.o.push(0x9a); }
        self.f(m, dbl); if !dbl { self.o.push(0xbb); }
        if dbl { self.f(a, true); if o1 { self.o.push(0x9a); } self.call(FMA); self.fput(d, true, true); return true; }
        self.o.push(0xa2); self.f(a, false); self.o.push(0xbb); if o1 { self.o.push(0x9a); } self.b(&[0xa0]); self.tee(D0 + 1);
        self.b(&[0xbd, 0x42]); sleb(&mut self.o, 0x1fff_ffff); self.b(&[0x83, 0x42]); sleb(&mut self.o, 0x1000_0000); self.o.push(0x51);
        self.get(D0 + 1); self.b(&[0x99, 0x44]); self.o.extend(f64::from_bits(0x381 << 52).to_le_bytes()); self.o.push(0x63); self.get(D0 + 1); self.b(&[0x44, 0, 0, 0, 0, 0, 0, 0, 0, 0x62, 0x71, 0x72]);
        self.bail_if();
        self.get(D0 + 1); self.o.push(0xb6); self.fput(d, false, true);
        true
    }
    fn fp(&mut self, i: u32) -> bool {
        let (d, n, m, sf, ty) = (rd(i), rn(i), rm(i), i >> 31 != 0, i >> 22 & 3);
        let top = i >> 24;
        if top == 0x1f { return self.fma(i); }
        if top != 0x1e && top != 0x9e { return if top & 0x9f == 0x0e || top & 0x9f == 0x0f || top == 0x5e || top == 0x7e || top == 0x5f || top == 0x7f { self.vector(i) } else { false }; }
        if ty > 1 { return false; }
        let dbl = ty == 1;
        if i >> 21 & 1 == 0 {
            // with a point at a fixed place: the power of two is exact
            let (fb, o) = (64 - (i >> 10 & 63), i >> 16 & 31);
            if !sf && fb > 32 { return false; }
            let two = |g: &mut Gen, e: i32| { if dbl { g.o.push(0x44); g.o.extend(((1023 + e) as u64).wrapping_shl(52).to_le_bytes()); g.o.push(0xa2); } else { g.o.push(0x43); g.o.extend(((127 + e) as u32).wrapping_shl(23).to_le_bytes()); g.o.push(0x94); } };
            match o {
                2 | 3 => { self.x(n); if !sf { self.o.push(0xa7); } self.o.push((match (dbl, sf) { (false, false) => 0xb2, (false, true) => 0xb4, (true, false) => 0xb7, _ => 0xb9 }) + (o & 1) as u8); two(self, -(fb as i32)); self.fput(d, dbl, false); }
                24 | 25 => { self.f(n, dbl); two(self, fb as i32); self.b(&[0xfc, (sf as u8) << 2 | (dbl as u8) << 1 | (o & 1) as u8]); if !sf { self.o.push(0xad); } self.wz(d); }
                _ => return false,
            }
            return true;
        }
        // an operation of two, as the opcodes of f32 and f64 lie
        let op = |k: u8| if dbl { 0x99 + k } else { 0x8b + k };
        if i >> 10 & 63 == 0 {
            let (rmode, o) = (i >> 19 & 3, i >> 16 & 7);
            match (rmode, o) {
                (_, 0 | 1) => {
                    self.f(n, dbl);
                    if rmode != 3 { self.o.push(op([5, 2, 3][rmode as usize])); }
                    self.b(&[0xfc, (sf as u8) << 2 | (dbl as u8) << 1 | o as u8]);
                    if !sf { self.o.push(0xad); }
                    self.wz(d);
                }
                (0, 4 | 5) => {
                    self.v(n); self.set(VT); self.away(dbl); self.get(VT); self.simd(if dbl { 33 } else { 31 }); self.o.push(0);
                    let t = if dbl { D0 } else { S0 }; self.tee(t); self.get(t); self.o.push(if dbl { 0x62 } else { 0x5c }); self.bail_if();
                    self.get(t); self.b(&[0xfc, (sf as u8) << 2 | (dbl as u8) << 1 | o as u8 & 1]);
                    if !sf { self.o.push(0xad); }
                    self.wz(d);
                }
                (0, 2 | 3) => { self.x(n); if !sf { self.o.push(0xa7); } self.o.push((match (dbl, sf) { (false, false) => 0xb2, (false, true) => 0xb4, (true, false) => 0xb7, _ => 0xb9 }) + (o & 1) as u8); self.fput(d, dbl, false); }
                (0, 6) if sf == dbl => { self.v(n); if dbl { self.simd(29); self.o.push(0); } else { self.simd(27); self.b(&[0, 0xad]); } self.wz(d); }
                (0, 7) if sf == dbl => { self.zero(); self.x(n); if !sf { self.low(); } self.simd(30); self.o.push(0); self.putv(d); }
                _ => return false,
            }
            return true;
        }
        if top != 0x1e { return false; }
        match i >> 10 & 3 {
            0 if i >> 10 & 31 == 16 => match i >> 15 & 63 {
                0 => { self.f(n, dbl); self.fput(d, dbl, false); }
                k @ 1..=3 => { self.f(n, dbl); self.o.push(op([0, 0, 1, 6][k as usize])); self.fput(d, dbl, k == 3); }
                4 if dbl => { self.f(n, true); self.o.push(0xb6); self.fput(d, false, true); }
                5 if !dbl => { self.f(n, false); self.o.push(0xbb); self.fput(d, true, true); }
                12 => { self.v(n); self.set(VT); self.away(dbl); self.get(VT); self.simd(if dbl { 33 } else { 31 }); self.o.push(0); self.fput(d, dbl, true); }
                // to a whole number: to the nearest, up, down, towards zero; or as the mode says, which is to the nearest here
                k @ (8..=11 | 14 | 15) => { self.f(n, dbl); self.o.push(op([5, 2, 3, 4, 0, 0, 5, 5][k as usize - 8])); self.fput(d, dbl, true); }
                _ => return false,
            },
            0 if i >> 10 & 15 == 8 => { self.fpair(n, if i >> 3 & 1 != 0 { None } else { Some(m) }, dbl); self.set(FB); self.set(FA); self.lazy(FCMP); }
            0 if i >> 10 & 7 == 4 => { let r = super::simd::imm8(dbl, i >> 13 & 255); self.simd(12); self.o.extend(r.to_le_bytes()); self.o.extend([0; 8]); self.putv(d); }
            1 => { self.cond(i >> 12 & 15); self.compare_if(FCMP, i & 15, |g| g.fpair(n, Some(m), dbl)); }
            2 => {
                let k = i >> 12 & 15;
                if k > 8 { return false; }
                self.f(n, dbl); self.f(m, dbl); self.o.push(op([9, 10, 7, 8, 12, 11, 12, 11, 9][k as usize]));
                // (of two that are none, or of nothing times something endless, the interpreter knows what comes out)
                if k == 8 { let t = if dbl { D0 + 1 } else { S0 + 1 }; self.tee(t); self.get(t); self.o.push(if dbl { 0x62 } else { 0x5c }); self.bail_if(); self.get(t); self.o.push(op(1)); }
                self.fput(d, dbl, true);
            }
            3 => { self.f(n, dbl); self.f(m, dbl); self.cond(i >> 12 & 15); self.o.push(0x1b); self.fput(d, dbl, false); }
            _ => return false,
        }
        true
    }
}
