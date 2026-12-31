//! Java code, translated into WebAssembly while it runs.
//!
//! The interpreter stays, and at every moment everything lies where it expects it: registers are written to the frame at once, and before anybody else can look
//! `F_PC` says which instruction is at hand. So exceptions, the collector and threads need nothing new, and an instruction that is not known here, or that goes
//! wrong, is left to the interpreter (`one`, INTERP). What is gained: nobody decodes instructions, values stay in locals within a piece of straight code, and calls
//! go from function to function.
//!
//! A method becomes a function of its thread and the piece to begin with. Pieces lie in their order: a jump forward leaves blocks, one back goes round the loop
//! that all of them are in, over a table. It returns why it ended. If a method that it called ends in another way than by returning, it ends in the same way,
//! and `go` starts again with the innermost one.
use crate::answers::{FIELD, METHOD, STATIC, TYPE};
use crate::class::*;
use crate::dex::*;
use crate::heap::*;
use crate::interp::*;
use crate::regmap::insn_len;
use crate::vm::*;
use std::collections::HashMap;
use std::mem::offset_of;

/// The method has returned; there is another frame on top; the interpreter has to do the instruction; the time is over; something to raise is in `TRAP`
const RET: i32 = 0;
const SWITCH: i32 = 1;
const INTERP: i32 = 2;
const YIELD: i32 = 3;
const RAISE: i32 = 4;

/// Methods with higher numbers are not translated
const MANY: usize = 1 << 19;
/// Work between two samples, and in how many of these a method has to be on top
const CHUNK: i32 = 2000;
const HOT: u8 = 12;
/// After so many calls a method is translated without that: those that only give back something take no time that a sample would see
const CALLED: u16 = 3000;
/// So many calls lie on the stack of the machine at most. One of a method with many registers counts for more (`enter`): its locals take that much room there
const DEEP: i32 = 240;
/// In `Vm::trace` (`trace` in the message `init`): write down what is translated, and translate early, so that tests meet more of it
const T_JIT: u32 = 1 << 30;
/// To find what is missing when a turn ends: turns of as many units as bits 16 to 27 say, and a collection every few KiB
const T_SHORT: u32 = 1 << 29;

/// Makes functions out of a module, and says where in the table of functions the first one is; 0: that did not work
pub type Make = fn(&[u8]) -> u32;
static mut MAKE: Option<Make> = None;
pub fn offer(f: Make) { unsafe { MAKE = Some(f); } }

static mut VM: *mut Vm = std::ptr::null_mut();
static mut LEFT: i32 = 0;
static mut DEPTH: i32 = 0;
static mut SPENT: i32 = 0;
static mut TRAP: Option<Trap> = None;
static mut S: Option<State> = None;
struct State { /* for each method where its function is in the table, 0: nowhere */ code: Box<[u32]>, /* and which unit it is */ unit: Box<[u32]>, units: Vec<Box<[u32]>>, /* how often a sample met it, and how often it was called without a translation */ heat: HashMap<MethodId, u8>, calls: Box<[u16]>, pub bytes: usize }
#[allow(static_mut_refs)]
fn s() -> &'static mut State { unsafe { S.get_or_insert_with(|| State { code: vec![0; MANY].into(), unit: vec![0; MANY].into(), units: vec![], heat: HashMap::new(), calls: vec![0; MANY].into(), bytes: 0 }) } }
/// How many methods are translated, and how many bytes that are
#[allow(static_mut_refs)]
pub fn count() -> (usize, usize) { unsafe { S.as_ref().map_or((0, 0), |s| (s.units.len(), s.bytes)) } }

/// Work on the frame on top.
pub fn go(vm: &mut Vm, t: &mut Thread, budget: &mut i32) -> Stop {
    if vm.trace & (T_JIT | T_SHORT) == 0 { return go_(vm, t, budget); }
    if vm.trace & T_SHORT != 0 && vm.slice == 0 { (vm.slice, vm.heap.check, vm.heap.young_limit) = ((vm.trace >> 16 & 0xfff) as i32, true, 96 << 10); }
    if vm.trace & T_JIT == 0 { return go_(vm, t, budget); }
    // who works how much, every hundred million units
    static mut H: Option<HashMap<(MethodId, bool), (u64, u64)>> = None;
    static mut ALL: u64 = 0;
    let (m, was) = (*t.w(t.fp + F_METHOD), *budget);
    let r = go_(vm, t, budget);
    #[allow(static_mut_refs)]
    unsafe {
        let h = H.get_or_insert_with(HashMap::new);
        let (n, quick) = ((was - *budget).max(0) as u64, (m as usize) < MANY && s().code[m as usize] != 0);
        let e = h.entry((m, quick)).or_default();
        *e = (e.0 + n, e.1 + 1);
        ALL += n;
        if ALL > 100_000_000 {
            ALL = 0;
            let mut l: Vec<_> = std::mem::take(h).into_iter().collect();
            l.sort_by_key(|x| std::cmp::Reverse(x.1.0));
            for ((m, q), (n, k)) in l.into_iter().take(14) { let s = vm.mpretty(m); vm.log(5, "wj", &format!("= {:5.1}% in {k} turns {} {s}", n as f64 / 1e6, if q { "quick" } else { "slow " })); }
        }
    }
    r
}
fn go_(vm: &mut Vm, t: &mut Thread, budget: &mut i32) -> Stop {
    unsafe {
        if MAKE.is_none() { return exec::<false>(vm, t, budget); }
        let m = *t.w(t.fp + F_METHOD);
        let code = if (m as usize) < MANY { s().code[m as usize] } else { 0 };
        if code == 0 {
            if (m as usize) < MANY && *t.w(t.fp + F_PC) == 0 {
                let c = &mut s().calls[m as usize];
                *c = c.saturating_add(1);
                if *c == (if vm.trace & T_JIT != 0 { 100 } else { CALLED }) && translate(vm, m) { return Stop::Switch; }
            }
            // in small portions: whoever is on top when one ends is counted
            let part = (*budget).min(CHUNK);
            let mut b = part;
            let r = exec::<false>(vm, t, &mut b);
            *budget -= part - b;
            // (it often ends early, with a call of somebody who is translated)
            SPENT += part - b;
            if SPENT >= CHUNK { SPENT = 0; sample(vm, t, m); }
            return if matches!(r, Stop::Yield) && b <= 0 && *budget > 0 { Stop::Switch } else { r };
        }
        let pc = *t.w(t.fp + F_PC);
        let Ok(way) = s().units[s().unit[m as usize] as usize].binary_search(&pc) else { return exec::<true>(vm, t, budget) };
        (VM, LEFT, DEPTH) = (&raw mut *vm, *budget, 0);
        let f: extern "C" fn(*mut Thread, i32) -> i32 = std::mem::transmute(code as usize);
        let r = f(t, way as i32);
        *budget = LEFT;
        if vm.trace & T_JIT != 0 { why(vm, t, r); }
        match r {
            // the one who called is on top now, behind his call
            RET => { *t.w(t.fp + F_PC) += 3; Stop::Switch }
            INTERP => exec::<true>(vm, t, budget),
            YIELD => Stop::Yield,
            RAISE => { #[allow(static_mut_refs)] let x = TRAP.take(); Stop::Trap(x.unwrap()) }
            _ => Stop::Switch,
        }
    }
}
/// Why and where does translated code end most?
fn why(vm: &mut Vm, t: &Thread, r: i32) {
    static mut H: Option<HashMap<(MethodId, u32, i32), u32>> = None;
    static mut N: u32 = 0;
    #[allow(static_mut_refs)]
    unsafe {
        let h = H.get_or_insert_with(HashMap::new);
        *h.entry((*t.w(t.fp + F_METHOD), *t.w(t.fp + F_PC), r)).or_default() += 1;
        N += 1;
        if N < 1_000_000 { return; }
        N = 0;
        let mut l: Vec<_> = std::mem::take(h).into_iter().collect();
        l.sort_by_key(|x| std::cmp::Reverse(x.1));
        for ((m, pc, r), k) in l.into_iter().take(8) { let x = vm.mth(m); let d = vm.dex(x.dex as u32); let op = rd16(d.data, x.code as usize + 16 + pc as usize * 2); let s = vm.mpretty(m); vm.log(5, "wj", &format!("? {k} code {r} at {pc:#x} op {op:04x} {s}")); }
    }
}
/// Somebody is at work: the one on top, or, if that one is translated, `was`, who was there before.
fn sample(vm: &mut Vm, t: &Thread, was: MethodId) {
    let top = *t.w(t.fp + F_METHOD);
    let m = if *t.w(t.fp + F_FLAGS) & FK_MASK == FK_DEX && (top as usize) < MANY && s().code[top as usize] == 0 { top } else { was };
    if m as usize >= MANY || s().code[m as usize] != 0 { return; }
    let h = s().heat.entry(m).or_default();
    *h = h.saturating_add(1);
    if *h == (if vm.trace & T_JIT != 0 { 2 } else { HOT }) { translate(vm, m); }
}
fn translate(vm: &mut Vm, m: MethodId) -> bool {
    if s().code[m as usize] != 0 { return false; }
    if let Some((body, ways)) = Gen::method(vm, m) {
        if vm.trace & T_JIT != 0 { let n = vm.mpretty(m); vm.log(5, "wj", &format!("{} pieces, {} bytes: {n}", ways.len(), body.len())); }
        let module = module(&body);
        let at = unsafe { MAKE.unwrap()(&module) };
        if at == 0 { return false; }
        let s = s();
        s.bytes += module.len();
        s.unit[m as usize] = s.units.len() as u32;
        s.units.push(ways.into());
        s.code[m as usize] = at;
        vm.mth(m).flags |= MF_CODE;
        return true;
    }
    false
}

// ---- what functions call ----
fn vm() -> &'static mut Vm { unsafe { &mut *VM } }
/// The interpreter does the instruction at hand. RET: behind it is `next`, in the same frame
#[no_mangle]
pub unsafe extern "C" fn wj_one(t: *mut Thread, next: u32) -> i32 {
    let t = &mut *t;
    let fp = t.fp;
    let mut b = LEFT;
    let r = exec::<true>(vm(), t, &mut b);
    LEFT = b;
    match r { Stop::Switch => if t.fp == fp && *t.w(fp + F_PC) == next { RET } else { SWITCH }, Stop::Yield => YIELD, Stop::Trap(x) => { TRAP = Some(x); RAISE } }
}
/// For one place that calls: the class that was here last, what is called for it, how many registers that has, and how it is done
#[repr(C)]
struct Cell { class: u32, m: u32, nr: u32, how: u32, off: u32, /* the method that the code names */ base: u32 }
const PLAIN: u32 = 1;
const GET: u32 = 2;
fn how(vm: &mut Vm, m: MethodId, n: u32) -> (u32, u32, u32) {
    let x = vm.mth(m);
    if x.flags & MF_CHECKED == 0 { analyse(vm, m); }
    let x = vm.mth(m);
    if x.flags & (MF_GETTER | MF_OVERRIDE | MF_HOOK) == MF_GETTER { return (0, GET, x.nat & 0xff_ffff); }
    if x.flags & (MF_GETTER | MF_SETTER | MF_NOP | MF_NATIVE | MF_OVERRIDE | MF_ABSTRACT | MF_SYNC | MF_HOOK) != 0 || x.ins() != n || m as usize >= MANY { return (0, 0, 0); }
    (vm.dex(x.dex as u32).code(x.code).regs as u32, PLAIN, 0)
}
#[no_mangle]
pub unsafe extern "C" fn wj_pick(c: *mut u32, class: u32, mn: u32) -> i32 {
    let vm = vm();
    let c = &mut *(c as *mut Cell);
    let m = vm.select(class, c.base);
    let (nr, mut how, off) = how(vm, m, mn);
    // the code here reads the field as what the method gives back: an int that comes out of a byte is none of that
    let kind = |t: u8| if t == b'[' { b'L' } else { t };
    if how == GET && kind((vm.mth(m).nat >> 24) as u8) != kind(vm.mshorty(c.base)[0]) { how = 0; }
    *c = Cell { class, m, nr, how, off, base: c.base };
    0
}
#[no_mangle]
pub unsafe extern "C" fn wj_isa(o: u32, c: u32) -> i32 { let vm = vm(); let k = vm.heap.class_of(o); (k == c || vm.instance_of(k, c)) as i32 }
#[no_mangle]
pub unsafe extern "C" fn wj_new(c: u32) -> i32 { let vm = vm(); if vm.heap.gc_request { 0 } else { vm.heap.new_obj(c) as i32 } }
#[no_mangle]
pub unsafe extern "C" fn wj_arr(c: u32, n: i32) -> i32 { let vm = vm(); if vm.heap.gc_request || n < 0 { 0 } else { vm.new_array(c, n as u32).map_or(0, |a| a as i32) } }
#[no_mangle]
pub unsafe extern "C" fn wj_str(d: u32, i: u32) -> i32 { vm().dex(d).r_strings.get(i) as i32 }
#[no_mangle]
pub unsafe extern "C" fn wj_cls(c: u32) -> i32 { vm().mirror(c) as i32 }
/// Put an object into an array if it fits.
#[no_mangle]
pub unsafe extern "C" fn wj_put(a: u32, i: u32, v: u32) -> i32 {
    let vm = vm();
    if v != 0 { let (e, vc) = (vm.cls(vm.heap.class_of(a)).elem(), vm.heap.class_of(v)); if e != vc && e != vm.k.object && !vm.instance_of(vc, e) { return 0; } }
    vm.heap.aset(a, i, v);
    1
}

// ---- WebAssembly ----
pub(crate) fn leb(o: &mut Vec<u8>, mut v: u32) { loop { let b = v as u8 & 127; v >>= 7; if v == 0 { o.push(b); return; } o.push(b | 128); } }
pub(crate) fn sleb(o: &mut Vec<u8>, mut v: i64) { loop { let b = v as u8 & 127; v >>= 7; if v == 0 && b & 64 == 0 || v == -1 && b & 64 != 0 { o.push(b); return; } o.push(b | 128); } }
const I32: u8 = 0x7f;
const I64: u8 = 0x7e;
const F32: u8 = 0x7d;
const F64: u8 = 0x7c;
/// Functions that come with the module: name, number of arguments. All of them are i32.
const NEEDS: [(&str, u8); 8] = [("one", 2), ("pick", 3), ("isa", 2), ("new", 1), ("arr", 2), ("str", 2), ("cls", 1), ("put", 3)];
const ONE: u32 = 0;
const PICK: u32 = 1;
const ISA: u32 = 2;
const NEW: u32 = 3;
const ARR: u32 = 4;
const STR: u32 = 5;
const CLS: u32 = 6;
const PUT: u32 = 7;
fn module(body: &[u8]) -> Vec<u8> {
    let mut o = b"\0asm\x01\0\0\0".to_vec();
    let mut sec = |id: u8, b: Vec<u8>| { o.push(id); leb(&mut o, b.len() as u32); o.extend(b); };
    // type k: k + 1 arguments
    sec(1, vec![3, 0x60, 1, I32, 1, I32, 0x60, 2, I32, I32, 1, I32, 0x60, 3, I32, I32, I32, 1, I32]);
    let mut b = vec![NEEDS.len() as u8 + 2, 1, b'e', 1, b'm', 2, 0, 1, 1, b'e', 1, b't', 1, 0x70, 0, 1];
    for (n, a) in NEEDS { b.extend([1, b'e', n.len() as u8]); b.extend(n.as_bytes()); b.extend([0, a - 1]); }
    sec(2, b);
    sec(3, vec![1, 1]);
    sec(7, vec![1, 1, b'f', 0, NEEDS.len() as u8]);
    let mut b = vec![1];
    leb(&mut b, body.len() as u32);
    b.extend(body);
    sec(10, b);
    o
}

/// How an instruction is done
#[derive(Clone, Copy, PartialEq)]
enum Plan { /* by code of its own */ Own, /* by the interpreter */ One, /* a call: of this method, whoever the object is */ Fixed(MethodId, u32), Virtual(MethodId), /* of one that does nothing, or gives or sets a field */ Nop, Get(u32, u8), Set(u32, u8) }
struct Gen<'a> { vm: &'a mut Vm, o: Vec<u8>, locals: Vec<u8>, /* the locals that hold registers, by number and type, and which of them hold what the frame has */ of: HashMap<(u16, u8), u32>, good: Vec<(u16, u8)>, c: &'static [u16], heads: Vec<u32>, plan: HashMap<u32, Plan>, /* blocks and ifs that are open within the piece */ nest: u32, at: usize, dex: u32, me: MethodId, pc: u32, tmp: [u32; 6] }
/// The locals with a fixed meaning: the thread, the piece to go to, where the frame is
const T: u32 = 0;
const WAY: u32 = 1;
const F: u32 = 2;

impl Gen<'_> {
    fn method(vm: &mut Vm, m: MethodId) -> Option<(Vec<u8>, Vec<u32>)> {
        let x = vm.mth(m);
        if x.code == 0 || x.flags & (MF_NATIVE | MF_ABSTRACT | MF_OVERRIDE) != 0 { return None; }
        let d = vm.dex(x.dex as u32);
        let ci = d.code(x.code);
        if ci.insns_size > 12_000 { return None; }
        let c: &'static [u16] = unsafe { std::slice::from_raw_parts(d.data.as_ptr().add(x.code as usize + 16) as *const u16, ci.insns_size as usize) };
        let mut g = Gen { vm, o: vec![], locals: vec![I32], of: HashMap::new(), good: vec![], c, heads: vec![0], plan: HashMap::new(), nest: 0, at: 0, dex: x.dex as u32, me: m, pc: 0, tmp: [0; 6] };
        for (k, t) in [I32, I32, I32, I32, I64, I64].into_iter().enumerate() { g.tmp[k] = g.local(t); }
        g.look();
        if g.heads.len() > 1500 { return None; }
        g.body();
        // locals, each one for itself
        let mut b = vec![];
        leb(&mut b, g.locals.len() as u32);
        for t in &g.locals { b.extend([1, *t]); }
        b.extend(g.o);
        Some((b, g.heads))
    }
    fn local(&mut self, t: u8) -> u32 { self.locals.push(t); self.locals.len() as u32 + 1 }
    /// Is it a table, and no instruction?
    fn table(&self, p: usize) -> bool { matches!(self.c[p], 0x100 | 0x200 | 0x300) }
    fn off32(&self, p: usize) -> i32 { (self.c[p + 1] as u32 | (self.c[p + 2] as u32) << 16) as i32 }
    /// Where a jump goes
    fn target(&self, p: usize) -> Option<u32> { let c = self.c; Some((p as i32 + match c[p] as u8 { 0x28 => (c[p] as i16 >> 8) as i32, 0x29 => c[p + 1] as i16 as i32, 0x2a => self.off32(p), 0x32..=0x3d => c[p + 1] as i16 as i32, _ => return None }) as u32) }
    fn cases(&self, p: usize) -> (i32, Vec<u32>) { let q = (p as i32 + self.off32(p)) as usize; let n = self.c[q + 1] as usize; (self.off32(q + 1), (0..n).map(|k| (p as i32 + self.off32(q + 3 + k * 2)) as u32).collect()) }
    /// Where pieces begin, and what is to be done with each instruction
    fn look(&mut self) {
        let mut p = 0;
        while p < self.c.len() {
            let n = insn_len(self.c, p);
            if !self.table(p) {
                let op = self.c[p] as u8;
                let l = self.decide(p, op);
                self.plan.insert(p as u32, l);
                if let Some(t) = self.target(p) { self.heads.extend([t, (p + n) as u32]); }
                if op == 0x2b { let t = self.cases(p).1; self.heads.extend(t); }
                // (the interpreter does this one, and here it goes on)
                if op == 0x2c { let q = (p as i32 + self.off32(p)) as usize; let n = self.c[q + 1] as usize; let t: Vec<u32> = (0..n).map(|k| (p as i32 + self.off32(q + 1 + n * 2 + k * 2)) as u32).collect(); self.heads.extend(t); }
                if matches!(op, 0x0e..=0x11 | 0x27 | 0x2b | 0x2c) || matches!(l, Plan::One | Plan::Fixed(..) | Plan::Virtual(_)) { self.heads.push((p + n) as u32); }
            }
            p += n;
        }
        let end = self.c.len() as u32;
        self.heads.sort_unstable();
        self.heads.dedup();
        self.heads.retain(|h| *h < end);
        let c = self.c;
        self.heads.retain(|h| !matches!(c[*h as usize], 0x100 | 0x200 | 0x300));
    }
    fn decide(&mut self, p: usize, op: u8) -> Plan {
        let dex = self.vm.dex(self.dex);
        let i = self.c.get(p + 1).copied().unwrap_or(0) as u32;
        match op {
            0x52..=0x5f => if self.vm.known(dex, FIELD, i) != 0 { Plan::Own } else { Plan::One },
            0x60..=0x6d => if self.vm.known(dex, STATIC, i) != 0 { Plan::Own } else { Plan::One },
            0x1f | 0x20 | 0x23 | 0x1c => if self.vm.known(dex, TYPE, i) != 0 { Plan::Own } else { Plan::One },
            0x22 => { let c = self.vm.known(dex, TYPE, i); if c == 0 { return Plan::One; } let k = self.vm.cls(c - 1); if k.status == Status::Initialized && k.access() & (ACC_ABSTRACT | ACC_INTERFACE) == 0 && k.flags & CF_FINALIZABLE == 0 { Plan::Own } else { Plan::One } }
            0x1a => if dex.r_strings.get(i) != 0 { Plan::Own } else { Plan::One },
            0x6e..=0x72 | 0x74..=0x78 => {
                let c = self.vm.known(dex, METHOD, i);
                if c == 0 { return Plan::One; }
                let mut m = c - 1;
                let n = if op >= 0x74 { self.c[p] >> 8 } else { self.c[p] >> 12 } as u32;
                let x = self.vm.mth(m);
                let kind = if op >= 0x74 { op - 0x74 } else { op - 0x6e };
                if kind == 3 && self.vm.cls(x.class).status != Status::Initialized || x.class == self.vm.k.string && x.flags & MF_CTOR != 0 || kind != 3 && n == 0 { return Plan::One; }
                if kind == 1 {
                    // one of a class above this one: which, does not depend on the object
                    if self.vm.cls(x.class).is_interface() { return Plan::One; }
                    let sup = self.vm.cls(self.vm.mth(self.me).class).sup;
                    if x.bits & M_VIRTUAL != 0 { m = self.vm.select(sup, m); }
                }
                let x = self.vm.mth(m);
                if matches!(kind, 0 | 4) && x.access() & (ACC_PRIVATE | ACC_FINAL) == 0 { return Plan::Virtual(m); }
                let (nr, how, off) = how(self.vm, m, n);
                let x = self.vm.mth(m);
                match how {
                    PLAIN => Plan::Fixed(m, nr),
                    GET => Plan::Get(off, (x.nat >> 24) as u8),
                    _ if x.flags & (MF_OVERRIDE | MF_HOOK) != 0 => Plan::One,
                    _ if x.flags & MF_SETTER != 0 => Plan::Set(x.nat & 0xff_ffff, (x.nat >> 24) as u8),
                    _ if x.flags & MF_NOP != 0 => Plan::Nop,
                    _ => Plan::One,
                }
            }
            0x00..=0x19 | 0x1b if op != 0x1b => Plan::Own,
            0x21 | 0x28..=0x2b | 0x2d..=0x3d | 0x44..=0x51 | 0x7b..=0xa9 | 0xab..=0xae | 0xb0..=0xc9 | 0xcb..=0xce | 0xd0..=0xe2 => Plan::Own,
            _ => Plan::One,
        }
    }

    // ---- small things ----
    fn b(&mut self, l: &[u8]) { self.o.extend_from_slice(l); }
    fn get(&mut self, l: u32) { self.o.push(0x20); leb(&mut self.o, l); }
    fn set(&mut self, l: u32) { self.o.push(0x21); leb(&mut self.o, l); }
    fn tee(&mut self, l: u32) { self.o.push(0x22); leb(&mut self.o, l); }
    fn int(&mut self, v: i32) { self.o.push(0x41); sleb(&mut self.o, v as i64); }
    fn long(&mut self, v: i64) { self.o.push(0x42); sleb(&mut self.o, v); }
    /// Read or write at an address and this far behind it
    fn mem(&mut self, op: u8, off: u32) { self.b(&[op, 0]); leb(&mut self.o, off); }
    fn call(&mut self, f: u32) { self.o.push(0x10); leb(&mut self.o, f); }
    fn open(&mut self) { self.b(&[0x04, 0x40]); self.nest += 1; }
    fn block(&mut self) { self.b(&[0x02, 0x40]); self.nest += 1; }
    fn other(&mut self) { self.o.push(0x05); }
    fn end(&mut self) { self.o.push(0x0b); self.nest -= 1; }
    fn br(&mut self, l: u32) { self.o.push(0x0c); leb(&mut self.o, l); }
    fn back(&mut self, why: i32) { self.int(why); self.o.push(0x0f); }
    fn field(&mut self, off: usize) { self.get(T); self.mem(0x28, off as u32); }
    fn place(v: u16) -> u32 { (HDR + v as u32) * 4 }
    fn find(&mut self) { self.field(offset_of!(Thread, stack)); self.field(offset_of!(Thread, fp)); self.b(&[0x41, 2, 0x74, 0x6a]); self.set(F); }
    fn save(&mut self, pc: u32) { self.get(F); self.int(pc as i32); self.mem(0x36, F_PC * 4); }
    /// The interpreter shall do this instruction, and whatever comes of it: it goes wrong.
    fn leave(&mut self) { let pc = self.pc; self.save(pc); self.back(INTERP); }
    /// With a condition on the stack
    fn leave_if(&mut self) { self.open(); self.leave(); self.end(); }

    // ---- registers ----
    fn reg(&mut self, v: u16, t: u8) {
        let l = match self.of.get(&(v, t)) { Some(l) => *l, None => { let l = self.local(t); self.of.insert((v, t), l); l } };
        if self.good.contains(&(v, t)) { self.get(l); return; }
        self.get(F);
        self.mem(match t { I32 => 0x28, I64 => 0x29, F32 => 0x2a, _ => 0x2b }, Self::place(v));
        self.tee(l);
        // what is read within an `if` is not there for those behind it
        if self.nest == 0 { self.good.push((v, t)); }
    }
    /// The value on the stack goes into a register. Not within an `if`
    fn put(&mut self, v: u16, t: u8) {
        let l = match self.of.get(&(v, t)) { Some(l) => *l, None => { let l = self.local(t); self.of.insert((v, t), l); l } };
        self.set(l);
        self.get(F);
        self.get(l);
        self.mem(match t { I32 => 0x36, I64 => 0x37, F32 => 0x38, _ => 0x39 }, Self::place(v));
        let wide = |t: u8| t == I64 || t == F64;
        self.good.retain(|(w, u)| !(*w == v || wide(t) && *w == v + 1 || wide(*u) && *w + 1 == v));
        if self.nest == 0 { self.good.push((v, t)); }
    }

    // ---- the way through ----
    fn piece(&self, pc: u32) -> usize { self.heads.binary_search(&pc).unwrap() }
    /// On to a piece: forward by leaving blocks, back round the loop, if there is time left
    fn jump(&mut self, to: u32) {
        let (j, n) = (self.piece(to), self.heads.len());
        if j > self.at { let l = (j - self.at - 1) as u32 + self.nest; self.br(l); return; }
        self.spend(4);
        self.open();
        self.save(to);
        self.back(YIELD);
        self.end();
        self.int(j as i32);
        self.set(WAY);
        let l = (n - 1 - self.at) as u32 + self.nest;
        self.br(l);
    }
    /// Is the time over after so much more work?
    fn spend(&mut self, n: i32) {
        let at = &raw const LEFT as u32;
        self.int(0); self.int(0); self.mem(0x28, at); self.int(n); self.b(&[0x6b]); let l = self.tmp[0]; self.tee(l); self.mem(0x36, at);
        self.get(l); self.int(0); self.b(&[0x4c]);
    }
    fn body(&mut self) {
        let n = self.heads.len();
        self.find();
        self.b(&[0x03, 0x40]);
        for _ in 0..n { self.b(&[0x02, 0x40]); }
        self.get(WAY);
        self.o.push(0x0e);
        leb(&mut self.o, n as u32 - 1);
        for k in 0..n { leb(&mut self.o, k as u32); }
        for k in 0..n {
            self.o.push(0x0b);
            (self.at, self.nest) = (k, 0);
            self.good.clear();
            let (mut p, end) = (self.heads[k] as usize, self.heads.get(k + 1).map_or(self.c.len(), |h| *h as usize));
            while p < end { if self.table(p) { break; } self.pc = p as u32; p += self.insn(p); }
        }
        self.b(&[0x00, 0x0b, 0x00, 0x0b]);
    }
    fn one(&mut self, next: u32) {
        let pc = self.pc;
        self.save(pc);
        self.get(T);
        self.int(next as i32);
        self.call(ONE);
        let l = self.tmp[0];
        self.tee(l);
        self.open();
        self.get(l);
        self.o.push(0x0f);
        self.end();
        self.find();
        self.good.clear();
    }

    // ---- calls ----
    fn args(&self, p: usize) -> Vec<u16> {
        let (i, w) = (self.c[p], self.c[p + 2]);
        if i as u8 >= 0x74 { (0..i >> 8).map(|k| w + k).collect() } else { let l = w as u32 | (i as u32 >> 8 & 15) << 16; (0..i >> 12).map(|k| (l >> (4 * k) & 15) as u16).collect() }
    }
    /// What a field holds, as the result of a call
    fn result(&mut self, off: u32, ty: u8) {
        let op = match ty { b'Z' => 0x2d, b'B' => 0x2c, b'S' => 0x2e, b'C' => 0x2f, b'J' | b'D' => 0x29, _ => 0x28 };
        self.mem(op, off);
        if op != 0x29 { self.b(&[0xad]); }
        let l = self.tmp[4];
        self.set(l);
        self.get(T); self.get(l); self.mem(0x37, offset_of!(Thread, ret) as u32);
        self.get(T); self.int(matches!(ty, b'L' | b'[') as i32); self.mem(0x3a, offset_of!(Thread, ret_ref) as u32);
    }
    /// Make a frame for a method and call it. `m` and `nr` are known, or in a cell
    fn enter(&mut self, args: &[u16], m: Result<(MethodId, u32), u32>) {
        let pc = self.pc;
        let [_, sp, h, nr, ..] = self.tmp;
        self.field(offset_of!(Thread, sp)); self.set(sp);
        match m { Ok((_, n)) => self.int(n as i32), Err(cell) => { self.int(0); self.mem(0x28, cell + 8); } }
        self.set(nr);
        // no room: the interpreter knows what to do
        self.get(sp); self.get(nr); self.b(&[0x6a]); self.int(HDR as i32 + 32); self.b(&[0x6a]); self.field(offset_of!(Thread, cap)); self.b(&[0x4b]);
        self.leave_if();
        self.field(offset_of!(Thread, stack)); self.get(sp); self.b(&[0x41, 2, 0x74, 0x6a]); self.set(h);
        self.get(h); self.get(sp); self.field(offset_of!(Thread, fp)); self.b(&[0x6b]); self.mem(0x36, F_PREV * 4);
        self.get(h); match m { Ok((m, _)) => self.int(m as i32), Err(cell) => { self.int(0); self.mem(0x28, cell + 4); } } self.mem(0x36, F_METHOD * 4);
        for f in [F_PC, F_FLAGS, F_LOCK] { self.get(h); self.int(0); self.mem(0x36, f * 4); }
        // where the arguments go: the last registers
        for (k, v) in args.iter().enumerate() {
            self.get(h); self.get(nr); self.int(HDR as i32 - args.len() as i32); self.b(&[0x6a, 0x41, 2, 0x74, 0x6a]);
            self.reg(*v, I32);
            self.mem(0x36, k as u32 * 4);
        }
        self.save(pc);
        self.get(T); self.get(sp); self.mem(0x36, offset_of!(Thread, fp) as u32);
        self.get(T); self.get(sp); self.get(nr); self.b(&[0x6a]); self.int(HDR as i32); self.b(&[0x6a]); self.mem(0x36, offset_of!(Thread, sp) as u32);
        self.spend(8);
        self.open(); self.back(YIELD); self.end();
        // is it translated, too, and is there room on the stack of the machine?
        let l = self.tmp[0];
        let code = s().code.as_ptr() as u32;
        match m { Ok((m, _)) => { self.int(0); self.mem(0x28, code + m * 4); } Err(cell) => { self.int(0); self.mem(0x28, cell + 4); self.b(&[0x41, 2, 0x74]); self.mem(0x28, code); } }
        self.tee(nr); self.b(&[0x45]);
        let (deep, mine) = (&raw const DEPTH as u32, 1 + self.vm.regs(self.me) as i32 / 16);
        self.int(0); self.mem(0x28, deep); self.int(DEEP); self.b(&[0x4a, 0x72]);
        self.open(); self.back(SWITCH); self.end();
        self.int(0); self.int(0); self.mem(0x28, deep); self.int(mine); self.b(&[0x6a]); self.mem(0x36, deep);
        self.get(T); self.int(0); self.get(nr); self.b(&[0x11, 1, 0]);
        self.int(0); self.int(0); self.mem(0x28, deep); self.int(mine); self.b(&[0x6b]); self.mem(0x36, deep);
        self.tee(l);
        self.open(); self.get(l); self.o.push(0x0f); self.end();
    }
    fn invoke(&mut self, p: usize, plan: Plan) {
        let args = self.args(p);
        let next = (p + 3) as u32;
        let base = self.vm.heap.base as u32;
        if !matches!(self.c[p] as u8, 0x71 | 0x77) { self.reg(args[0], I32); self.b(&[0x45]); self.leave_if(); }
        match plan {
            Plan::Nop => {}
            Plan::Get(off, ty) => { self.reg(args[0], I32); self.result(base + off, ty); }
            Plan::Set(off, ty) => {
                self.reg(args[0], I32);
                if matches!(ty, b'J' | b'D') && args[1] + 1 == args[2] { self.reg(args[1], I64); }
                else if matches!(ty, b'J' | b'D') { self.reg(args[1], I32); self.b(&[0xad]); self.reg(args[2], I32); self.b(&[0xad]); self.long(32); self.b(&[0x86, 0x84]); }
                else { self.reg(args[1], I32); }
                self.mem(match ty { b'Z' | b'B' => 0x3a, b'S' | b'C' => 0x3b, b'J' | b'D' => 0x37, _ => 0x36 }, base + off);
                if matches!(ty, b'L' | b'[') { self.dirty(args[0]); }
            }
            Plan::Fixed(m, nr) => { self.enter(&args, Ok((m, nr))); self.find(); self.good.clear(); }
            Plan::Virtual(m) => {
                let n = args.len() as u32;
                let cell = Box::leak(Box::new(Cell { class: NONE, m: 0, nr: 0, how: 0, off: 0, base: m })) as *const _ as u32;
                let k = self.tmp[0];
                self.reg(args[0], I32); self.mem(0x28, base); self.int(H_CLASS_SHIFT as i32); self.b(&[0x76]); self.tee(k);
                self.int(0); self.mem(0x28, cell); self.b(&[0x47]);
                self.open(); self.int(cell as i32); self.get(k); self.int(n as i32); self.call(PICK); self.b(&[0x1a]); self.end();
                for v in &args { self.reg(*v, I32); self.b(&[0x1a]); }
                self.block();
                self.int(0); self.mem(0x28, cell + 12); self.int(PLAIN as i32); self.b(&[0x47]);
                self.open();
                if n == 1 {
                    let ty = self.vm.mshorty(m)[0];
                    if ty != b'V' {
                        self.int(0); self.mem(0x28, cell + 12); self.int(GET as i32); self.b(&[0x46]);
                        self.open(); self.reg(args[0], I32); self.int(0); self.mem(0x28, cell + 16); self.b(&[0x6a]); self.result(base, ty); self.br(2); self.end();
                    }
                }
                // (what is not valid any more after `one` is so on a way that ends here)
                let good = self.good.clone();
                self.one(next); self.br(1); self.end();
                self.good = good;
                self.enter(&args, Err(cell)); self.find();
                self.end();
                self.good.clear();
            }
            _ => unreachable!(),
        }
    }
    fn dirty(&mut self, o: u16) { self.reg(o, I32); self.int(CARD_SHIFT as i32); self.b(&[0x76]); self.int(1); let c = self.vm.heap.cards as u32; self.mem(0x3a, c); }

    // ---- instructions ----
    /// Two registers become a third one.
    fn three(&mut self, p: usize, short: bool, from: u8, to: u8, op: &[u8]) {
        let (d, a, b) = self.names(p, short);
        self.reg(a, from); self.reg(b, from); self.b(op); self.put(d, to);
    }
    fn names(&self, p: usize, short: bool) -> (u16, u16, u16) { let i = self.c[p]; if short { (i >> 8 & 15, i >> 8 & 15, i >> 12) } else { (i >> 8, self.c[p + 1] & 255, self.c[p + 1] >> 8) } }
    fn shift(&mut self, p: usize, short: bool, op: u8) { let (d, a, b) = self.names(p, short); self.reg(a, I64); self.reg(b, I32); self.b(&[0xad, op]); self.put(d, I64); }
    fn divide(&mut self, p: usize, short: bool, wide: bool, rem: bool) {
        let (d, a, b) = self.names(p, short);
        let t = if wide { I64 } else { I32 };
        self.reg(b, t); self.b(&[if wide { 0x50 } else { 0x45 }]); self.leave_if();
        self.reg(a, t); self.reg(b, t);
        self.over(wide, rem);
        self.put(d, t);
    }
    /// The smallest number divided by -1 is itself, and not an error
    fn over(&mut self, wide: bool, rem: bool) {
        let (x, y) = if wide { (self.tmp[4], self.tmp[5]) } else { (self.tmp[0], self.tmp[1]) };
        let t = if wide { I64 } else { I32 };
        self.set(y); self.set(x);
        self.get(y); if wide { self.long(-1); self.b(&[0x51]) } else { self.int(-1); self.b(&[0x46]) }
        self.b(&[0x04, t]);
        if wide { self.long(0) } else { self.int(0) }
        if !rem { self.get(x); self.b(&[if wide { 0x7d } else { 0x6b }]); }
        self.other();
        self.get(x); self.get(y); self.b(&[match (wide, rem) { (false, false) => 0x6d, (false, true) => 0x6f, (true, false) => 0x7f, _ => 0x81 }]);
        self.o.push(0x0b);
    }
    fn literal(&mut self, d: u16, a: u16, v: i32, op: u8) {
        const OPS: [u8; 11] = [0x6a, 0x6b, 0x6c, 0, 0, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76];
        match op {
            1 => { self.int(v); self.reg(a, I32); self.b(&[0x6b]); }
            3 | 4 => { if v == 0 { self.leave(); return; } self.reg(a, I32); self.int(v); if v == -1 { self.over(false, op == 4); } else { self.b(&[if op == 3 { 0x6d } else { 0x6f }]); } }
            _ => { self.reg(a, I32); self.int(v); self.b(&[OPS[op as usize]]); }
        }
        self.put(d, I32);
    }
    /// The array in b and the index in c, if there is such an element: leaves its address
    fn element(&mut self, p: usize, size: u8) {
        let (_, a, x) = self.names(p, false);
        let base = self.vm.heap.base as u32;
        self.reg(a, I32); self.b(&[0x45]); self.leave_if();
        self.reg(x, I32); self.reg(a, I32); self.mem(0x28, base + 4); self.b(&[0x4f]); self.leave_if();
        self.reg(a, I32); self.reg(x, I32); if size > 0 { self.int(size as i32); self.b(&[0x74]); } self.b(&[0x6a]);
    }
    /// Returns how long the instruction is.
    fn insn(&mut self, p: usize) -> usize {
        let c = self.c;
        let i = c[p];
        let op = i as u8;
        let n = insn_len(c, p);
        let (aa, a, b) = (i >> 8, i >> 8 & 15, i >> 12);
        let next = (p + n) as u32;
        let u = |k: usize| c[p + k];
        let base = self.vm.heap.base as u32;
        let dex = self.vm.dex(self.dex);
        match self.plan[&(p as u32)] {
            Plan::One => { self.one(next); return n; }
            Plan::Own => {}
            l => { self.invoke(p, l); return n; }
        }
        match op {
            0x00 => {}
            0x01 | 0x07 => { self.reg(b, I32); self.put(a, I32); }
            0x02 | 0x08 => { self.reg(u(1), I32); self.put(aa, I32); }
            0x03 | 0x09 => { self.reg(u(2), I32); self.put(u(1), I32); }
            0x04 => { self.reg(b, I64); self.put(a, I64); }
            0x05 => { self.reg(u(1), I64); self.put(aa, I64); }
            0x06 => { self.reg(u(2), I64); self.put(u(1), I64); }
            0x0a | 0x0c => { self.field(offset_of!(Thread, ret)); self.put(aa, I32); self.get(T); self.int(0); self.mem(0x3a, offset_of!(Thread, ret_ref) as u32); }
            0x0b => { self.get(T); self.mem(0x29, offset_of!(Thread, ret) as u32); self.put(aa, I64); }
            0x0d => { self.field(offset_of!(Thread, exc)); self.put(aa, I32); self.get(T); self.int(0); self.mem(0x36, offset_of!(Thread, exc) as u32); }
            0x0e..=0x11 => {
                let k = self.tmp[1];
                // only from one plain frame to another one
                self.get(F); self.mem(0x28, F_FLAGS * 4);
                self.get(F); self.get(F); self.mem(0x28, F_PREV * 4); self.b(&[0x41, 2, 0x74, 0x6b]); self.tee(k); self.mem(0x28, F_FLAGS * 4); self.int(FK_MASK as i32); self.b(&[0x71, 0x72]);
                self.leave_if();
                self.get(T);
                match op { 0x0e => self.long(0), 0x10 => self.reg(aa, I64), _ => { self.reg(aa, I32); self.b(&[0xad]); } }
                self.mem(0x37, offset_of!(Thread, ret) as u32);
                self.get(T); self.int((op == 0x11) as i32); self.mem(0x3a, offset_of!(Thread, ret_ref) as u32);
                self.get(T); self.field(offset_of!(Thread, fp)); self.mem(0x36, offset_of!(Thread, sp) as u32);
                self.get(T); self.field(offset_of!(Thread, fp)); self.get(F); self.mem(0x28, F_PREV * 4); self.b(&[0x6b]); self.mem(0x36, offset_of!(Thread, fp) as u32);
                self.back(RET);
            }
            0x12 => { self.int((i as i16 >> 12) as i32); self.put(a, I32); }
            0x13 => { self.int(u(1) as i16 as i32); self.put(aa, I32); }
            0x14 => { self.int(self.off32(p)); self.put(aa, I32); }
            0x15 => { self.int(((u(1) as u32) << 16) as i32); self.put(aa, I32); }
            0x16 => { self.long(u(1) as i16 as i64); self.put(aa, I64); }
            0x17 => { self.long(self.off32(p) as i64); self.put(aa, I64); }
            0x18 => { self.long((u(1) as u64 | (u(2) as u64) << 16 | (u(3) as u64) << 32 | (u(4) as u64) << 48) as i64); self.put(aa, I64); }
            0x19 => { self.long(((u(1) as u64) << 48) as i64); self.put(aa, I64); }
            0x1a => { let l = self.tmp[0]; self.int(self.dex as i32); self.int(u(1) as i32); self.call(STR); self.tee(l); self.b(&[0x45]); self.leave_if(); self.get(l); self.put(aa, I32); }
            0x1c => { let k = self.vm.known(dex, TYPE, u(1) as u32); if k == 0 { self.leave(); return n; } self.int(k as i32 - 1); self.call(CLS); self.put(aa, I32); }
            0x1f => { let k = self.vm.known(dex, TYPE, u(1) as u32); if k == 0 { self.leave(); return n; } self.reg(aa, I32); self.open(); self.reg(aa, I32); self.int(k as i32 - 1); self.call(ISA); self.b(&[0x45]); self.leave_if(); self.end(); }
            0x20 => { let k = self.vm.known(dex, TYPE, u(1) as u32); if k == 0 { self.leave(); return n; } self.reg(b, I32); self.b(&[0x04, I32]); self.nest += 1; self.reg(b, I32); self.int(k as i32 - 1); self.call(ISA); self.other(); self.int(0); self.end(); self.put(a, I32); }
            0x21 => { self.reg(b, I32); self.b(&[0x45]); self.leave_if(); self.reg(b, I32); self.mem(0x28, base + 4); self.put(a, I32); }
            0x22 | 0x23 => {
                let k = self.vm.known(dex, TYPE, u(1) as u32);
                if k == 0 { self.leave(); return n; }
                let l = self.tmp[0];
                self.int(k as i32 - 1);
                if op == 0x22 { self.call(NEW); } else { self.reg(b, I32); self.call(ARR); }
                self.tee(l); self.b(&[0x45]); self.leave_if();
                self.get(l); self.put(if op == 0x22 { aa } else { a }, I32);
            }
            0x28..=0x2a => { let t = self.target(p).unwrap(); self.jump(t); }
            0x2b => {
                let (first, to) = self.cases(p);
                let to: Vec<u32> = to.into_iter().map(|t| self.piece(t) as u32).collect();
                let (k, m, l) = (self.tmp[1], to.len() as i32, (self.heads.len() - 1 - self.at) as u32);
                let table = Box::leak(to.into_boxed_slice()).as_ptr() as u32;
                self.spend(4); self.open(); let pc = self.pc; self.save(pc); self.back(YIELD); self.end();
                self.reg(aa, I32); self.int(first); self.b(&[0x6b]); self.tee(k); self.int(m); self.b(&[0x49]);
                self.open(); self.get(k); self.b(&[0x41, 2, 0x74]); self.mem(0x28, table); self.set(WAY); self.br(l + 1); self.end();
            }
            0x2d..=0x30 => {
                // a number that is none is smaller in one kind and larger in the other
                let t = if op < 0x2f { F32 } else { F64 };
                let (d, x, y) = self.names(p, false);
                let (lt, gt, eq) = if t == F32 { (0x5d, 0x5e, 0x5b) } else { (0x63, 0x64, 0x61) };
                let g = op & 1 == 0;
                self.int(if g { -1 } else { 1 }); self.int(0); self.int(if g { 1 } else { -1 }); self.reg(x, t); self.reg(y, t); self.b(&[eq, 0x1b]); self.reg(x, t); self.reg(y, t); self.b(&[if g { lt } else { gt }, 0x1b]);
                self.put(d, I32);
            }
            0x31 => { let (d, x, y) = self.names(p, false); self.reg(x, I64); self.reg(y, I64); self.b(&[0x55]); self.reg(x, I64); self.reg(y, I64); self.b(&[0x53, 0x6b]); self.put(d, I32); }
            0x32..=0x3d => {
                const OPS: [u8; 6] = [0x46, 0x47, 0x48, 0x4e, 0x4a, 0x4c];
                if op < 0x38 { self.reg(a, I32); self.reg(b, I32); } else { self.reg(aa, I32); self.int(0); }
                self.b(&[OPS[((op - 0x32) % 6) as usize]]);
                let t = self.target(p).unwrap();
                let j = self.piece(t);
                if j > self.at { let l = (j - self.at - 1) as u32; self.o.push(0x0d); leb(&mut self.o, l); } else { self.open(); self.jump(t); self.end(); }
            }
            0x44..=0x4a => {
                let (s, l, t) = match op { 0x45 => (3, 0x29, I64), 0x47 => (0, 0x2d, I32), 0x48 => (0, 0x2c, I32), 0x49 => (1, 0x2f, I32), 0x4a => (1, 0x2e, I32), _ => (2, 0x28, I32) };
                self.element(p, s); self.mem(l, base + 8); self.put(aa, t);
            }
            0x4d => { self.element(p, 0); self.b(&[0x1a]); let (_, x, y) = self.names(p, false); self.reg(x, I32); self.reg(y, I32); self.reg(aa, I32); self.call(PUT); self.b(&[0x45]); self.leave_if(); }
            0x4b..=0x51 => { let (s, l, t) = match op { 0x4c => (3, 0x37, I64), 0x4e | 0x4f => (0, 0x3a, I32), 0x50 | 0x51 => (1, 0x3b, I32), _ => (2, 0x36, I32) }; self.element(p, s); self.reg(aa, t); self.mem(l, base + 8); }
            0x52..=0x5f => {
                let off = self.vm.known(dex, FIELD, u(1) as u32);
                if off == 0 { self.leave(); return n; }
                self.reg(b, I32); self.b(&[0x45]); self.leave_if();
                self.reg(b, I32);
                let k = (op - 0x52) % 7;
                let t = if k == 1 { I64 } else { I32 };
                if op < 0x59 { self.mem([0x28, 0x29, 0x28, 0x2d, 0x2c, 0x2f, 0x2e][k as usize], base + off); self.put(a, t); }
                else { self.reg(a, t); self.mem([0x36, 0x37, 0x36, 0x3a, 0x3a, 0x3b, 0x3b][k as usize], base + off); if k == 2 { self.dirty(b); } }
            }
            0x60..=0x6d => {
                let at = self.vm.known(dex, STATIC, u(1) as u32);
                if at == 0 { self.leave(); return n; }
                let (q, flag) = (self.vm.slots.at(at) as u32, self.vm.slots.flag(at) as u32);
                let k = (op - 0x60) % 7;
                let t = if k == 1 { I64 } else { I32 };
                // a reference that the collector has not heard of
                if op == 0x69 { self.int(0); self.mem(0x2d, flag); self.b(&[0x45]); self.leave_if(); }
                self.int(0);
                if op < 0x67 { self.mem(if k == 1 { 0x29 } else { 0x28 }, q); self.put(aa, t); }
                else { self.reg(aa, t); match k { 3 => { self.int(0xff); self.b(&[0x71]); } 4 => self.b(&[0xc0]), 5 => { self.int(0xffff); self.b(&[0x71]); } 6 => self.b(&[0xc1]), _ => {} } self.mem(if k == 1 { 0x37 } else { 0x36 }, q); }
            }
            0x7b => { self.int(0); self.reg(b, I32); self.b(&[0x6b]); self.put(a, I32); }
            0x7c => { self.reg(b, I32); self.int(-1); self.b(&[0x73]); self.put(a, I32); }
            0x7d => { self.long(0); self.reg(b, I64); self.b(&[0x7d]); self.put(a, I64); }
            0x7e => { self.reg(b, I64); self.long(-1); self.b(&[0x85]); self.put(a, I64); }
            0x7f => { self.reg(b, I32); self.int(i32::MIN); self.b(&[0x73]); self.put(a, I32); }
            0x80 => { self.reg(b, I64); self.long(i64::MIN); self.b(&[0x85]); self.put(a, I64); }
            0x81..=0x8f => {
                let (from, to, o): (u8, u8, &[u8]) = match op {
                    0x81 => (I32, I64, &[0xac]), 0x82 => (I32, F32, &[0xb2]), 0x83 => (I32, F64, &[0xb7]), 0x84 => (I64, I32, &[0xa7]), 0x85 => (I64, F32, &[0xb4]), 0x86 => (I64, F64, &[0xb9]),
                    0x87 => (F32, I32, &[0xfc, 0]), 0x88 => (F32, I64, &[0xfc, 4]), 0x89 => (F32, F64, &[0xbb]), 0x8a => (F64, I32, &[0xfc, 2]), 0x8b => (F64, I64, &[0xfc, 6]), 0x8c => (F64, F32, &[0xb6]),
                    0x8d => (I32, I32, &[0xc0]), 0x8e => (I32, I32, &[0x41, 0xff, 0xff, 3, 0x71]), _ => (I32, I32, &[0xc1]),
                };
                self.reg(b, from); self.b(o); self.put(a, to);
            }
            0x90..=0xce => {
                let (k, short) = if op < 0xb0 { (op - 0x90, false) } else { (op - 0xb0, true) };
                match k {
                    3 | 4 => self.divide(p, short, false, k == 4),
                    14 | 15 => self.divide(p, short, true, k == 15),
                    0..=10 => self.three(p, short, I32, I32, &[[0x6a, 0x6b, 0x6c, 0, 0, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76][k as usize]]),
                    11..=18 => self.three(p, short, I64, I64, &[[0x7c, 0x7d, 0x7e, 0, 0, 0x83, 0x84, 0x85][k as usize - 11]]),
                    19..=21 => self.shift(p, short, 0x86 + k - 19),
                    22..=25 => self.three(p, short, F32, F32, &[0x92 + k - 22]),
                    _ => self.three(p, short, F64, F64, &[0xa0 + k - 27]),
                }
            }
            0xd0..=0xd7 => self.literal(a, b, u(1) as i16 as i32, op - 0xd0),
            0xd8..=0xe2 => self.literal(aa, u(1) & 255, (u(1) as i16 >> 8) as i32, op - 0xd8),
            _ => self.leave(),
        }
        n
    }
}
