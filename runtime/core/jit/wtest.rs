//! Translated code against the interpreter: random instructions with random registers and memory have to leave the same behind, and take as long.
//! The page's program carries this (`arm_test` in web/src/lib.rs), so that it runs where the code runs: tools/armtest.mjs.
use super::info::{self, info};
use super::super::cpu::*;

// ---- as in jit/test.rs, which compares the translator for x86-64 in the same way ----
pub struct Rng(u64);
impl Rng {
    pub fn new(seed: u64) -> Rng { Rng(seed | 1) }
    pub fn next(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0.wrapping_mul(0x2545_f491_4f6c_dd1d) }
    fn below(&mut self, n: u64) -> u64 { (self.next() >> 32) * n >> 32 }
    fn pick<T: Copy>(&mut self, l: &[T]) -> T { l[self.below(l.len() as u64) as usize] }
}
/// Whole numbers near the edges as often as any others
fn int(r: &mut Rng) -> u64 { let k = r.next(); match k & 15 { 0 => 0, 1 => u64::MAX, 2 => 1 << (k >> 8 & 63), 3 => (1u64 << (k >> 8 & 63)).wrapping_sub(1), 4 => i32::MIN as i64 as u64, 5 => 0x8000_0000, 6 => i64::MIN as u64, 7 => i64::MAX as u64, 8 => k >> 32 & 255, 9 => !(k >> 32 & 255), 10 => k >> 32, 11 => 0xffff_ffff, _ => r.next() } }
fn single(r: &mut Rng) -> u32 { let k = r.next(); match k & 15 { 0 => 0, 1 => 0x8000_0000, 2 => 0x7f80_0000, 3 => 0xff80_0000, 4 => 0x7fc0_0000 | k as u32 >> 12, 5 => 0xffc0_0000, 6 => 0x7f80_0000 | (k >> 40) as u32 & 0x3f_ffff | 1, 7 => k as u32 >> 9 | (k as u32) << 31, 8 => ((k >> 32) as i32 as f32).to_bits(), 9 => (k >> 40) as i16 as f32 as u32, 10 => ((k >> 40) as i16 as f32 * 0.5).to_bits(), 11 => 1f32.to_bits(), 12 => 0x4f00_0000 | (k >> 20) as u32 & 0x8000_0001, _ => ((r.next() as i32 as f64 / 65536.) as f32).to_bits() } }
fn double(r: &mut Rng) -> u64 { let k = r.next(); match k & 15 { 0 => 0, 1 => 1 << 63, 2 => 0x7ff << 52, 3 => 0xfff << 52, 4 => 0x7ff8 << 48 | k >> 20, 5 => 0xfff8 << 48, 6 => 0x7ff << 52 | k >> 14 | 1, 7 => k >> 12 | k << 63, 8 => ((k >> 8) as i64 as f64).to_bits(), 9 => ((k >> 40) as i16 as f64 * 0.5).to_bits(), 10 => 1f64.to_bits(), 11 => 0x43e0 << 48, 12 => 0x41e0 << 48, 13 => 0xc3e0 << 48, _ => (r.next() as i64 as f64 / 1048576.).to_bits() } }
fn vector(r: &mut Rng) -> [u64; 2] { let mut two = |r: &mut Rng| match r.below(4) { 0 => double(r), 1 => single(r) as u64 | (single(r) as u64) << 32, 2 => int(r), _ => { let k = r.next(); let e = [0u8, 1, 0x7f, 0x80, 0xff, 0xfe]; let mut b = [0u8; 8]; for (j, b) in b.iter_mut().enumerate() { *b = if k >> j & 1 != 0 { e[(k >> (8 + j * 4)) as usize % 6] } else { r.next() as u8 }; } u64::from_le_bytes(b) } }; let a = two(r); [a, if r.below(4) == 0 { 0 } else { two(r) }] }
/// Kinds of instructions: the bits that are fixed, and those that may be anything
pub const KINDS: &[(&str, u32, u32)] = &[
    ("adr", 0x1000_0000, 0xe0ff_ffff), ("addsub imm", 0x1100_0000, 0xe07f_ffff), ("logic imm", 0x1200_0000, 0xe07f_ffff), ("mov wide", 0x1280_0000, 0xe07f_ffff), ("bitfield", 0x1300_0000, 0xe07f_ffff), ("extr", 0x1380_0000, 0x805f_ffff),
    ("logic reg", 0x0a00_0000, 0xe0ff_ffff), ("addsub reg", 0x0b00_0000, 0xe0df_ffff), ("addsub ext", 0x0b20_0000, 0xe01f_ffff), ("adc", 0x1a00_0000, 0xe01f_03ff), ("ccmp", 0x3a40_0000, 0xc01f_fbef), ("csel", 0x1a80_0000, 0xc01f_f7ff), ("mul", 0x1b00_0000, 0x80ff_ffff), ("div and shifts", 0x1ac0_0000, 0x801f_3fff), ("one operand", 0x5ac0_0000, 0x8000_1fff),
    ("fp two", 0x1e20_0800, 0x005f_f3ff), ("fp one", 0x1e20_4000, 0x0047_83ff), ("fp one", 0x1e20_4000, 0x0047_83ff), ("fcmp", 0x1e20_2000, 0x005f_03f8), ("fcsel", 0x1e20_0c00, 0x005f_f3ff), ("fccmp", 0x1e20_0400, 0x005f_f3ff), ("fmov imm", 0x1e20_1000, 0x005f_e01f), ("fmadd", 0x1f00_0000, 0x007f_ffff), ("fp int", 0x1e20_0000, 0x805f_03ff), ("fp fixed", 0x1e00_0000, 0x805b_ffff),
    ("vector three", 0x0e20_0400, 0x60df_fbff), ("vector three", 0x0e20_0400, 0x60df_fbff), ("vector long", 0x0e20_0000, 0x60df_f3ff), ("vector misc", 0x0e20_0800, 0x60c1_f3ff), ("vector misc", 0x0e20_0800, 0x60c1_f3ff), ("vector across", 0x0e30_0800, 0x60c1_f3ff), ("vector copy", 0x0e00_0400, 0x601f_7bff), ("permute", 0x0e00_0800, 0x40df_73ff), ("ext", 0x2e00_0000, 0x401f_7bff), ("tbl", 0x0e00_0000, 0x401f_73ff), ("vector imm", 0x0f00_0400, 0x6007_fbff), ("vector shift", 0x0f00_0400, 0x607f_fbff), ("vector shift", 0x0f00_0400, 0x607f_fbff), ("vector element", 0x0f00_0000, 0x60ff_fbff),
    ("scalar three", 0x5e20_0400, 0x20df_fbff), ("scalar misc", 0x5e20_0800, 0x20c1_f3ff), ("scalar pair", 0x5e30_0800, 0x20c1_f3ff), ("scalar copy", 0x5e00_0400, 0x001f_03ff), ("scalar shift", 0x5f00_0400, 0x207f_fbff), ("scalar element", 0x5f00_0000, 0x20ff_fbff), ("aes", 0x4e28_4800, 0x0000_33ff), ("sha", 0x5e00_0000, 0x001f_73ff),
    ("load uimm", 0x3900_0000, 0xc4c0_1fff), ("load imm9", 0x3800_0000, 0xc4df_ffff), ("load reg", 0x3820_0800, 0xc4df_f3ff), ("load reg", 0x3820_4800, 0xc4df_b3ff), ("pair", 0x2800_0000, 0xc5c7_ffff), ("exclusive", 0x0800_0000, 0xc0df_ffff), ("atomic", 0x3820_0000, 0xc0df_f3ff), ("structs", 0x0c00_0000, 0x40df_ffff), ("lane structs", 0x0d00_0000, 0x40ff_ffff), ("literal", 0x1800_0000, 0xc400_001f),
    ("tpidr", 0xd51b_d040, 0x0020_001f), ("nzcv", 0xd51b_4200, 0x0020_001f), ("barrier", 0xd503_309f, 0x0000_0f60), ("zva", 0xd50b_7420, 0x0000_001f),
];
/// Registers that hold addresses (and the index), and the counter of loops: only memory instructions may change them.
const KEEP: u32 = 0xff80_0000 & !(3 << 29);
const BASES: [u32; 4] = [26, 27, 28, 31];
/// Does the interpreter know this instruction?
fn known(i: u32, at: u64, literal: bool) -> bool {
    thread_local! { static M: Vec<u64> = vec![0; 2048]; }
    M.with(|m| { let mut c = Cpu::default(); let a = m.as_ptr() as u64 + 8192; for b in 26..29 { c.x[b] = a; } c.sp = a; c.pc = at + 4; if literal { return true; } table()[(i >> 21) as usize](&mut c, i); c.stop.is_none() })
}
/// A random instruction that the interpreter knows
pub fn instruction(r: &mut Rng, k: usize, at: u64) -> u32 {
    loop {
        let (name, fix, free) = KINDS[k];
        let mut i = fix | r.next() as u32 & free;
        let mem = matches!(name, "load uimm" | "load imm9" | "load reg" | "pair" | "exclusive" | "atomic" | "structs" | "lane structs" | "zva");
        if mem {
            let b = r.pick(&BASES);
            if name == "zva" { i = i & !31 | r.pick(&[26, 27, 28]); } else { i = i & !(31 << 5) | b << 5; }
            if name == "load reg" || matches!(name, "structs" | "lane structs") { i = i & !(31 << 16) | if name == "load reg" || i >> 23 & 1 != 0 { r.pick(&[25, 31]) << 16 } else { 0 }; }
            // what is unpredictable is not tested
            let (t, n, m, t2) = (i & 31, i >> 5 & 31, i >> 16 & 31, i >> 10 & 31);
            if i >> 26 & 1 == 0 && (t == n || name == "pair" && (t2 == n || t == t2)) && n != 31 { continue; }
            if name == "exclusive" && (m == t || m == n || i >> 21 & 1 != 0 && (i >> 31 == 0 || t2 == m || t == t2)) { continue; }
            if i >> 26 & 1 != 0 && name == "pair" && t == t2 { continue; }
        }
        let f = info(i, at);
        if f.k != info::K::Op { continue; }
        if f.w & KEEP & !(if mem { 1 << (i >> 5 & 31) } else { 0 }) != 0 { continue; }
        if known(i, at, name == "literal") { return i; }
    }
}
const HALF: usize = 1 << 14;
pub struct Lab { pub code: Vec<u32>, pub mem: Vec<u8>, pub base: u64, pub at: u64 }
impl Lab {
    pub fn new() -> Lab { let code = vec![0u32; 4096]; let at = (code.as_ptr() as u64 + 4095) & !4095; let mem = vec![0u8; HALF * 2 + 64]; let base = (mem.as_ptr() as u64 + 63 & !63) + HALF as u64; Lab { code, mem, base, at } }
    fn put(&mut self, w: &[u32]) { for (k, w) in w.iter().enumerate() { unsafe { *((self.at + k as u64 * 4) as *mut u32) = *w; } } }
}
pub fn state(r: &mut Rng, l: &Lab) -> Cpu {
    let mut c = Cpu::default();
    for k in 0..31 { c.x[k] = int(r); }
    for k in 0..32 { c.v[k] = vector(r); }
    c.x[23] = 1 + r.below(4);
    c.x[24] = 0;
    c.x[25] = r.below(64);
    for k in [26, 27, 28] { c.x[k] = l.base + r.below(256); }
    c.sp = l.base + r.below(16) * 16;
    c.set_nzcv((r.next() as u32) << 28);
    c.tpidr = r.next();
    c.excl = if r.below(2) == 0 { c.x[26] } else { 0 };
    // half of the time there is still what was read
    c.seen = if r.below(2) == 0 { unsafe { (c.x[26] as usize as *const [u64; 2]).read_unaligned() } } else { [r.next(), r.next()] };
    c.pc = l.at;
    c
}

// ---- programs ----
const HLT: u32 = 0xd440_0000;
const NOP: u32 = 0xd503_201f;
/// Some instructions (all of one kind, if `only` says which) with jumps over one or two of them; perhaps a loop around all, and a call
fn program(r: &mut Rng, at: u64, only: Option<usize>) -> Vec<u32> {
    let mut w = vec![];
    let n = if only.is_some() && r.below(2) == 0 { 1 } else { 1 + r.below(14) };
    let any = |r: &mut Rng, w: &Vec<u32>| { let k = only.filter(|_| n == 1 || r.below(4) != 0).unwrap_or_else(|| r.below(KINDS.len() as u64) as usize); instruction(r, k, at + w.len() as u64 * 4) };
    for _ in 0..n {
        let far = (2 + r.below(2) as u32) << 5;
        match r.below(if n == 1 { 1 } else { 12 }) {
            1 => w.push(0x5400_0000 | far | r.below(16) as u32),
            2 => w.push(0x3400_0000 | (r.next() as u32 & 0x8100_0000) | far | r.below(23) as u32),
            3 => w.push(0x3600_0000 | (r.next() as u32 & 0x81f8_0000) | far | r.below(23) as u32),
            // what a compiler writes before a jump
            4 => { w.push(0x6b00_001f | (r.next() as u32 & 0x8000_0000) | (r.below(23) as u32) << 16 | (r.below(23) as u32) << 5); w.push(0x5400_0000 | far | r.below(14) as u32); }
            _ => { let i = any(r, &w); w.push(i); }
        }
    }
    // where jumps go that lead out of all that; then round again as often as x23 says, which no jump may get around
    w.extend([NOP, NOP, NOP]);
    if r.below(3) == 0 { w.push(0xf100_06f7); let back = (-(w.len() as i32)) as u32 & 0x7ffff; w.push(0x5400_0001 | back << 5); }
    w.push(HLT);
    // a function behind all that, and somebody who calls it
    if r.below(4) == 0 {
        let (f, p) = (w.len(), r.below(w.len() as u64 - 1) as usize);
        for _ in 0..1 + r.below(3) { loop { let i = any(r, &w); if info(i, 0).w >> 30 & 1 == 0 { w.push(i); break; } } }
        w.push(0xd65f_03c0);
        if info(w[p], 0).k == info::K::Op {
            if r.below(2) == 0 { w.insert(p, 0x9400_0000 | (f + 1 - p) as u32); } else {
                // by way of a few instructions that read from a table where it is, as between libraries
                w.insert(p, 0x9400_0000 | (w.len() + 1 - p) as u32);
                let slot = (w.len() + 5) & !1;
                w.extend([0x9000_0010, 0xf940_0211 | (slot as u32 / 2) << 10, 0x9100_0210 | (slot as u32 * 4) << 10, 0xd61f_0220]);
                w.resize(slot, 0);
                let to = at + (f as u64 + 1) * 4;
                w.extend([to as u32, (to >> 32) as u32]);
            }
        }
    }
    w
}
fn differ(a: &Cpu, b: &Cpu) -> String {
    for k in 0..31 { if a.x[k] != b.x[k] { return format!("x{k} {:x} not {:x}", b.x[k], a.x[k]); } }
    for k in 0..32 { if a.v[k] != b.v[k] { return format!("v{k} {:x?} not {:x?}", b.v[k], a.v[k]); } }
    if a.sp != b.sp { return format!("sp {:x} not {:x}", b.sp, a.sp); }
    if a.pc != b.pc { return format!("pc {:x} not {:x}", b.pc, a.pc); }
    if a.nzcv() != b.nzcv() { return format!("flags {:x} not {:x}", b.nzcv() >> 28, a.nzcv() >> 28); }
    if (a.tpidr, a.excl, a.seen, a.fpcr, a.fpsr, a.x[31]) != (b.tpidr, b.excl, b.seen, b.fpcr, b.fpsr, b.x[31]) { return "something of the thread or of what is exclusive".into(); }
    String::new()
}
static mut SAID: String = String::new();
/// The program that is under way, if it does not get to its end
static mut NOW: Vec<u32> = vec![];
#[allow(static_mut_refs)]
pub fn said() -> &'static str { unsafe { if !NOW.is_empty() { SAID.push_str(&format!("did not end: {}\n", NOW.iter().map(|w| format!("{w:08x}")).collect::<Vec<_>>().join(" "))); NOW.clear(); } &SAID } }
/// `rounds` programs from `seed`; the lower half of `only`, less 1, is the kind of instruction, 0 for all; the upper half is the first round that is not left out. How many came out differently; `said` tells about the first ones, and
/// how many instructions of each kind had code of their own.
#[allow(static_mut_refs)]
pub fn run(seed: u32, rounds: u32, only: u32) -> u32 {
    let (mut r, mut l, mut bad) = (Rng::new(seed as u64 * 0x9e37_79b9 + 1), Lab::new(), 0);
    let said = unsafe { &mut SAID };
    said.clear();
    let (mut own, mut all) = (vec![0u32; KINDS.len()], vec![0u32; KINDS.len()]);
    for round in 0..rounds {
        let w = program(&mut r, l.at, (only & 0xffff).checked_sub(1).map(|k| k as usize));
        super::invalidate(l.at, 4096 * 4);
        l.put(&w);
        unsafe { NOW = w.clone(); }
        let mut a = state(&mut r, &l);
        // sometimes there is nothing where a register points, and nothing near it (and none of it is where memory may grow to meanwhile)
        if r.below(10) == 0 { a.x[26 + r.below(3) as usize] = r.pick(&[0, 0x10, 0x800, 1 << 40, u64::MAX - 7, 0xffff_0000]); }
        let mem = unsafe { std::slice::from_raw_parts_mut((l.base as usize - HALF) as *mut u8, HALF * 2) };
        if round & 63 == 0 { for b in mem.iter_mut() { *b = r.next() as u8; } }
        if round < only >> 16 { continue; }
        let (mut b, before) = (a.clone(), mem.to_vec());
        let ra = a.interpret(100_000);
        if ra.0 == Stop::Budget { continue; }
        let mem_a = mem.to_vec();
        mem.copy_from_slice(&before);
        let (n0, s0) = (super::stats().native, super::stats().slow);
        if !super::force(&b, l.at) { bad += 1; if bad < 12 { said.push_str(&format!("round {round}: no unit for {:08x?}\n", w)); } continue; }
        // (a program of one instruction and what stands behind every one)
        if let Some(k) = (only & 0xffff).checked_sub(1).filter(|_| w.len() == 5) { all[k as usize] += 1; own[k as usize] += (super::stats().native - n0 == 4) as u32; }
        let rb = super::run(&mut b, 100_000);
        let mem_b = &*mem;
        let mut d = differ(&a, &b);
        if d.is_empty() && ra != rb { d = format!("ends with {rb:?}, not {ra:?}"); }
        if d.is_empty() && mem_a != mem_b { let k = (0..HALF * 2).find(|k| mem_a[*k] != mem_b[*k]).unwrap(); d = format!("memory at base{:+}: {:02x} not {:02x}", k as i64 - HALF as i64, mem_b[k], mem_a[k]); }
        if !d.is_empty() { bad += 1; if bad < 12 { said.push_str(&format!("round {round}: {d}\n  {}\n", w.iter().map(|w| format!("{w:08x}")).collect::<Vec<_>>().join(" "))); } }
    }
    unsafe { NOW.clear(); }
    for (k, (name, ..)) in KINDS.iter().enumerate() { if all[k] != 0 { said.push_str(&format!("{name}: {} of {} translated\n", own[k], all[k])); } }
    bad
}
