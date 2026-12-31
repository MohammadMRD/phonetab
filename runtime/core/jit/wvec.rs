//! Vector instructions as WebAssembly has them. What is not here, the interpreter does (fast.rs, simd.rs), and what comes out is the same:
//! where it would be a number that is none, the instruction is left to the interpreter, which knows which one.
use super::super::cpu::*;
use super::{Gen, VT, VU, VW, VX};

// by the size of a lane
const ADD: [u32; 4] = [110, 142, 174, 206];
const SUB: [u32; 4] = [113, 145, 177, 209];
const MUL: [u32; 4] = [0, 149, 181, 213];
const EQ: [u32; 4] = [35, 45, 55, 214];
const SHL: [u32; 4] = [107, 139, 171, 203];
const SPLAT: [u32; 4] = [15, 16, 17, 18];
const GET: [u32; 4] = [22, 25, 27, 29];
const PUT: [u32; 4] = [23, 26, 28, 30];
// from lanes of this size to those twice as wide: the lower half with a sign; 1 more for the upper half, 2 more without a sign
const WIDEN: [u32; 3] = [135, 167, 199];
const TIMES: [u32; 3] = [156, 188, 220];

impl Gen {
    /// The vector on the stack becomes register d, without its upper half if not `q`
    fn vput(&mut self, d: usize, q: bool) { if !q { self.half(); self.simd(78); } self.putv(d); }
    /// Ones in the lower half
    fn half(&mut self) { self.simd(12); self.o.extend([255; 8]); self.o.extend([0; 8]); }
    /// The same for a result with a point, in VT: if a lane that counts is no number, the interpreter does the instruction
    fn vres(&mut self, d: usize, dbl: bool, q: bool) { self.sure(dbl, q); self.get(VT); self.vput(d, q); }
    fn sure(&mut self, dbl: bool, q: bool) {
        self.get(VT); self.get(VT); self.simd(if dbl { 72 } else { 66 });
        if !q { self.half(); self.simd(78); }
        self.simd(83); self.bail_if();
    }
    /// Every other lane of the two vectors on the stack, from the first or from the second one on: of their lower halves if not `q`
    fn every_other(&mut self, size: usize, odd: usize, q: bool) {
        let (e, h) = (1usize << size, if q { 8 } else { 4 });
        let mut p = [0u8; 16];
        for (j, p) in p.iter_mut().enumerate().take(h * 2) { let k = j % h; *p = (j / h * 16 + (k / e * 2 + odd) * e + k % e) as u8; }
        self.shuffle(p);
    }
    /// The lower halves of the lanes on the stack, `size` as they will be: to the half of d that `q` names; the other half is kept, or empty
    fn narrow(&mut self, d: usize, size: usize, q: bool) { self.set(VT); self.get(VT); self.get(VT); self.every_other(size, 0, true); self.halves(d, q); }
    /// What is on the stack twice becomes the upper half of d, or all that d has
    fn halves(&mut self, d: usize, q: bool) {
        if !q { return self.vput(d, false); }
        self.set(VT); self.v(d); self.get(VT); self.shuffle([0, 1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 22, 23]); self.putv(d);
    }
    /// The same with every lane that does not fit as near as it can be. `kind`: 0 with a sign, 1 from a sign to none, 2 without
    fn fit(&mut self, d: usize, size: usize, kind: u32, q: bool) {
        if kind == 2 { self.int(if size == 0 { 0xff } else { 0xffff }); self.simd(SPLAT[size + 1]); self.simd([151, 183][size]); return self.narrow(d, size, q); }
        self.set(VT); self.get(VT); self.get(VT); self.simd([101, 133][size] + kind); self.halves(d, q);
    }
    /// VT to the nearest whole numbers, and from the middle between two away from zero. (What is endless becomes no number.)
    pub(super) fn away(&mut self, dbl: bool) {
        let (trunc, add) = if dbl { (122, 240) } else { (105, 228) };
        self.get(VT); self.set(VW); self.get(VT); self.simd(trunc); self.set(VU);
        self.get(VT); self.get(VU); self.simd(add + 1); self.set(VT);
        self.get(VU); self.get(VT); self.get(VT); self.simd(add); self.simd(trunc); self.simd(add);
        // (nothing keeps its sign)
        self.get(VW); self.simd(12); for k in 0..16 { self.o.push(if k % if dbl { 8 } else { 4 } == if dbl { 7 } else { 3 } { 0x80 } else { 0 }); } self.simd(78); self.simd(80); self.set(VT);
    }
    fn shuffle(&mut self, p: [u8; 16]) { self.simd(13); self.o.extend(p); }
    /// Two lanes of a local as doubles: the lower ones, or the upper ones
    fn wide(&mut self, l: u32, hi: bool) { self.get(l); if hi { self.get(l); self.shuffle([8, 9, 10, 11, 12, 13, 14, 15, 8, 9, 10, 11, 12, 13, 14, 15]); } self.simd(95); }
    /// VT * VU + VW in single precision, as exact as the instruction is: with doubles, whose product is exact. A sum right in the middle between
    /// two numbers would be rounded twice: that is for the interpreter.
    fn madd(&mut self, q: bool) {
        if super::fused() { self.get(VT); self.get(VU); self.get(VW); self.simd(0x105); self.set(VT); return; }
        for hi in [false, true] {
            if hi && !q { break; }
            self.wide(VT, hi); self.wide(VU, hi); self.simd(242); self.wide(VW, hi); self.simd(240); self.set(VX);
            self.get(VX); self.simd(12); self.o.extend([255, 255, 255, 0x1f, 0, 0, 0, 0, 255, 255, 255, 0x1f, 0, 0, 0, 0]); self.simd(78);
            self.simd(12); self.o.extend([0, 0, 0, 0x10, 0, 0, 0, 0, 0, 0, 0, 0x10, 0, 0, 0, 0]); self.simd(214); self.simd(83); self.bail_if();
            self.get(VX); self.simd(94);
        }
        if q { self.shuffle([0, 1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 22, 23]); }
        self.set(VT);
    }
    /// LD1 and ST1 of up to four registers, LD2 and ST2; one lane of a register, or a lane everywhere
    pub(super) fn structs(&mut self, i: u32) -> bool {
        let (t, n, m, q, s) = (rd(i), rn(i), rm(i), i >> 30 & 1, (i >> 10 & 3) as usize);
        let (load, back, op) = (i >> 22 & 1 != 0, i >> 23 & 1 != 0, i >> 12 & 15);
        let len;
        if i & 0xbf20_0000 == 0x0c00_0000 {
            let regs = match op { 7 => 1, 8 | 10 => 2, 6 => 3, 2 => 4, _ => return false };
            let (r, size) = (|k: usize| (t + k) & 31, 8 << q);
            len = regs as u32 * size;
            if op == 8 && s == 3 && q == 0 { return false; }
            self.sp(n); self.addr();
            if op != 8 { for k in 0..regs { self.access_v(3 + q, load, r(k), k as u32 * size); } }
            else if load {
                for (k, l) in [VT, VU].into_iter().enumerate() { self.here(); self.vmem(if q != 0 { 0 } else { 93 }, k as u32 * size); self.set(l); }
                for k in 0..2 { self.get(VT); self.get(VU); self.every_other(s, k, q != 0); self.vput(r(k), q != 0); }
            } else {
                for k in 0..1 + q as usize {
                    let mut p = [0u8; 16];
                    for (j, p) in p.iter_mut().enumerate() { let e = 1 << s; *p = ((j / e / 2 + k * (8 >> s)) * e + j / e % 2 * 16 + j % e) as u8; }
                    self.here(); self.v(t); self.v(r(1)); self.shuffle(p); self.vmem(11, k as u32 * 16);
                }
            }
        } else if i & 0xbf20_0000 == 0x0d00_0000 {
            let x = q << 3 | i >> 10 & 4 | s as u32;
            let (all, w) = match op >> 1 { 6 if load => (true, s), 0 => (false, 0), 2 => (false, 1), 4 => (false, 2 + (s & 1)), _ => return false };
            len = 1 << w;
            self.sp(n); self.addr(); self.here();
            if all { self.vmem(7 + s as u32, 0); self.vput(t, q != 0); }
            else { self.v(t); self.vmem(if load { 84 } else { 88 } + w as u32, 0); self.o.push((x >> w) as u8); if load { self.putv(t); } }
        } else { return false; }
        if back { self.get(super::TA); if m == 31 { self.long(len as i64) } else { self.x(m) } self.o.push(0x7c); self.put(n); }
        true
    }
    /// false: the interpreter does it
    pub(super) fn vector(&mut self, i: u32) -> bool {
        let (d, n, m, top) = (rd(i), rn(i), rm(i), i >> 24);
        let (q, u, size) = (i >> 30 & 1 != 0, i >> 29 & 1, (i >> 22 & 3) as usize);
        if top & 0x90 != 0 {
            // one lane becomes a register
            if top == 0x5e && i >> 21 & 1 == 0 && i >> 10 & 63 == 1 && size == 0 { let s = (i >> 16 & 31).trailing_zeros(); if s > 3 { return false; } self.zero(); self.v(n); self.simd(GET[s as usize]); self.o.push((i >> (17 + s) & (15 >> s)) as u8); self.simd(PUT[s as usize]); self.o.push(0); self.putv(d); return true; }
            // the lowest number times one lane
            if top == 0x5f && i >> 10 & 1 == 0 && i >> 12 & 15 == 9 && size >= 2 {
                let dbl = size == 3;
                self.f(n, dbl); self.v(m); self.simd(if dbl { 33 } else { 31 }); self.o.push((if dbl { i >> 11 & 1 } else { (i >> 11 & 1) << 1 | i >> 21 & 1 }) as u8); self.o.push(if dbl { 0xa2 } else { 0x94 });
                self.fput(d, dbl, true);
                return true;
            }
            return false;
        }
        if top & 1 == 0 && i >> 21 & 1 != 0 && i >> 10 & 1 != 0 {
            // three of a kind
            let (op, dbl, a) = (i >> 11 & 31, size & 1 != 0, size >> 1);
            let w: u32 = match (op, u) {
                (0x10, 0) => ADD[size], (0x10, _) => SUB[size], (0x13, 0) => MUL[size & if size == 3 { 0 } else { 3 }], (0x11, 1) => EQ[size],
                (0x06, 0) => [39, 49, 59, 217][size], (0x07, 0) => [43, 53, 63, 219][size],
                (0x06, _) if size < 3 => [40, 50, 60][size], (0x07, _) if size < 3 => [44, 54, 64][size],
                (0x0c, 0) if size < 3 => [120, 152, 184][size], (0x0c, _) if size < 3 => [121, 153, 185][size], (0x0d, 0) if size < 3 => [118, 150, 182][size], (0x0d, _) if size < 3 => [119, 151, 183][size],
                (0x01, 0) if size < 2 => [111, 143][size], (0x01, _) if size < 2 => [112, 144][size], (0x05, 0) if size < 2 => [114, 146][size], (0x05, _) if size < 2 => [115, 147][size],
                (0x02, 1) if size < 2 => [123, 155][size],
                _ => 0,
            };
            if size == 3 && !q && (w != 0 || op == 0x11) { return false; }
            if w != 0 { self.v(n); self.v(m); self.simd(w); self.vput(d, q); return true; }
            match (op, u) {
                (0x11, 0) => { self.v(n); self.v(m); self.simd(78); self.zero(); self.simd(EQ[size]); self.simd(77); }
                (0x12, _) if size == 1 || size == 2 => { self.v(d); self.v(n); self.v(m); self.simd(MUL[size]); self.simd(if u == 0 { ADD[size] } else { SUB[size] }); }
                (0x03, _) => match (u, size) {
                    (0, 0) => { self.v(n); self.v(m); self.simd(78); } (0, 1) => { self.v(n); self.v(m); self.simd(79); } (0, 2) => { self.v(n); self.v(m); self.simd(80); } (0, _) => { self.v(n); self.v(m); self.simd(77); self.simd(80); }
                    (_, 0) => { self.v(n); self.v(m); self.simd(81); } (_, 1) => { self.v(n); self.v(m); self.v(d); self.simd(82); } (_, 2) => { self.v(n); self.v(d); self.v(m); self.simd(82); } _ => { self.v(d); self.v(n); self.v(m); self.simd(82); }
                },
                (0x17, 0) => { if size == 3 && !q { return false; } self.v(n); self.v(m); self.every_other(size, 0, q); self.v(n); self.v(m); self.every_other(size, 1, q); self.simd(ADD[size]); }
                // with a point: doubles need the whole register
                _ if dbl && !q => return false,
                (0x1c, _) => { let k = match (u, a) { (0, 0) => 0, (1, 0) => 5, (1, 1) => 3, _ => return false }; self.v(n); self.v(m); self.simd((if dbl { 71 } else { 65 }) + k); }
                (0x19, 0) if dbl && super::fused() => { self.v(n); if a == 1 { self.simd(237); } self.v(m); self.v(d); self.simd(0x107); self.set(VT); self.vres(d, true, q); return true; }
                (0x19, 0) if !dbl => { self.v(n); if a == 1 { self.simd(225); } self.set(VT); self.v(m); self.set(VU); self.v(d); self.set(VW); self.madd(q); self.vres(d, false, q); return true; }
                (0x1a, 1) if a == 0 => { self.v(n); self.v(m); self.every_other(size | 2, 0, q); self.v(n); self.v(m); self.every_other(size | 2, 1, q); self.simd(if dbl { 240 } else { 228 }); self.set(VT); self.vres(d, dbl, q); return true; }
                _ => {
                    let k = match (op, u, a) { (0x1a, 0, 0) => 4, (0x1a, 0, 1) | (0x1a, 1, 1) => 5, (0x1b, 1, 0) => 6, (0x1f, 1, 0) => 7, (0x1e | 0x18, 0, 0) => 9, (0x1e | 0x18, 0, 1) => 8, _ => return false };
                    self.v(n); self.v(m); self.simd((if dbl { 236 } else { 224 }) + k);
                    if (op, u) == (0x1a, 1) { self.simd(if dbl { 236 } else { 224 }); }
                    self.set(VT); self.vres(d, dbl, q);
                    return true;
                }
            }
            self.vput(d, q);
            return true;
        }
        if top & 1 == 0 && i >> 21 & 1 != 0 && i >> 10 & 3 == 0 {
            // lanes that get wider, of the half that Q names, or narrower
            if size == 3 { return false; }
            let (op, half) = (i >> 12 & 15, q as u32 + 2 * u);
            match op {
                0..=3 => { self.v(n); if op & 1 == 0 { self.simd(WIDEN[size] + half); } self.v(m); self.simd(WIDEN[size] + half); self.simd(if op < 2 { ADD } else { SUB }[size + 1]); }
                4 | 6 => {
                    self.v(n); self.v(m); self.simd(if op == 4 { ADD } else { SUB }[size + 1]);
                    let bits = 8 << size;
                    if u != 0 { if size == 2 { self.long(1 << 31); } else { self.int(1 << (bits - 1)); } self.simd(SPLAT[size + 1]); self.simd(ADD[size + 1]); }
                    self.int(bits); self.simd(SHL[size + 1] + 2); self.narrow(d, size, q);
                    return true;
                }
                5 | 7 => {
                    // how far apart: the larger one less the smaller one
                    if op == 5 { self.v(d); }
                    self.v(n); self.v(m); self.simd([120, 152, 184][size] + u); self.v(n); self.v(m); self.simd([118, 150, 182][size] + u); self.simd(SUB[size]);
                    self.simd(WIDEN[size] + q as u32 + 2);
                    if op == 5 { self.simd(ADD[size + 1]); }
                }
                8 | 10 => { self.v(d); self.v(n); self.v(m); self.simd(TIMES[size] + half); self.simd(if op == 8 { ADD } else { SUB }[size + 1]); }
                12 => { self.v(n); self.v(m); self.simd(TIMES[size] + half); }
                _ => return false,
            }
            self.putv(d);
            return true;
        }
        if top & 1 == 0 && i >> 21 & 1 != 0 {
            if i >> 10 & 3 != 2 || i >> 17 & 15 != 0 { return false; }
            // one operand
            let (op, dbl) = (i >> 12 & 31, size & 1 != 0);
            match (op, u) {
                (0x05, 0) if size == 0 => { self.v(n); self.simd(98); }
                (0x05, 1) if size == 0 => { self.v(n); self.simd(77); }
                (0x0b | 0x08 | 0x09 | 0x0a, _) if size == 3 && !q => return false,
                (0x0b, _) => { self.v(n); self.simd([96, 128, 160, 192][size] + u); }
                (0x08, _) | (0x09, _) | (0x0a, 0) => { self.v(n); self.zero(); self.simd(match (op, u) { (8, 0) => [39, 49, 59, 217], (8, _) => [43, 53, 63, 219], (9, 0) => EQ, (9, _) => [41, 51, 61, 218], _ => [37, 47, 57, 216] }[size]); }
                (0x02, _) | (0x06, _) if size < 3 => {
                    if op == 6 { self.v(d); }
                    if size < 2 { self.v(n); self.simd([124, 126][size] + u); } else { for l in [true, false] { self.v(n); if l { self.int(32); self.simd(203); } self.int(32); self.simd(204 + u); } self.simd(206); }
                    if op == 6 { self.simd(ADD[size + 1]); }
                }
                (0x12, 0) if size < 3 => { self.v(n); self.narrow(d, size, q); return true; }
                (0x12, _) | (0x14, _) if size < 2 => { self.v(n); self.fit(d, size, if op == 0x12 { 1 } else { 2 * u }, q); return true; }
                (0x13, 1) if size < 3 => { self.v(n); self.simd(WIDEN[size] + q as u32 + 2); self.int(8 << size); self.simd(SHL[size + 1]); self.putv(d); return true; }
                // compared with nothing
                (0x0c | 0x0d, _) | (0x0e, 0) if size >= 2 && (q || !dbl) => { self.v(n); self.zero(); self.simd((if dbl { 71 } else { 65 }) + match (op, u) { (0x0c, 0) => 3, (0x0c, _) => 5, (0x0d, 0) => 0, (0x0d, _) => 4, _ => 2 }); }
                // to whole numbers: to the nearest, up, down, towards zero
                (0x18, 0) | (0x19, _) if q || !dbl => {
                    let k = if u == 1 { 0 } else { (op as usize & 1) * 2 + (size >> 1) };
                    self.v(n); self.simd(if dbl { [148, 116, 117, 122] } else { [106, 103, 104, 105] }[k]); self.set(VT); self.vres(d, dbl, q); return true;
                }
                (0x18, 1) if size < 2 && (q || !dbl) => { self.v(n); self.set(VT); self.away(dbl); self.vres(d, dbl, q); return true; }
                (0x1c, _) if size == 0 => { self.v(n); self.set(VT); self.away(false); self.sure(false, q); self.get(VT); self.simd(248 + u); }
                (0x1a, _) | (0x1b, _) if !dbl => { let k = (op as usize & 1) * 2 + (size >> 1); self.v(n); if k != 3 { self.simd([106, 103, 104][k]); } self.simd(248 + u); }
                (0x0f, _) if size >= 2 && (q || !dbl) => { self.v(n); self.simd((if dbl { 236 } else { 224 }) + u); }
                (0x1f, 1) if size >= 2 && (q || !dbl) => { self.v(n); self.simd(if dbl { 239 } else { 227 }); self.set(VT); self.vres(d, dbl, q); return true; }
                (0x1d, _) if size == 0 => { self.v(n); self.simd(250 + u); }
                (0x00, _) | (0x01, 0) => {
                    // lanes in groups, the other way around
                    let (g, e) = (if op == 1 { 2 } else if u == 1 { 4 } else { 8 }, 1usize << size);
                    if e >= g { return false; }
                    let mut p = [0u8; 16];
                    for (k, p) in p.iter_mut().enumerate() { let (base, at) = (k / g * g, k % g); *p = (base + (g / e - 1 - at / e) * e + at % e) as u8; }
                    self.v(n); self.v(n); self.shuffle(p);
                }
                _ => return false,
            }
            self.vput(d, q);
            return true;
        }
        if top & 1 == 0 {
            if i >> 15 & 1 != 0 { return false; }
            // lanes that a register names, out of one other
            if i & 0xbfe0_fc00 == 0x0e00_0000 { self.v(n); self.v(m); self.simd(14); self.vput(d, q); return true; }
            if u == 1 && i >> 10 & 1 == 0 && size == 0 {
                // EXT
                let k = (i >> 11 & 15) as u8;
                if !q && k > 7 { return false; }
                let mut p = [0u8; 16];
                for (j, p) in p.iter_mut().enumerate() { *p = (if q || j as u8 + k < 8 { j as u8 + k } else { j as u8 + k + 8 }) & 31; }
                self.v(n); self.v(m); self.shuffle(p); self.vput(d, q);
                return true;
            }
            if i >> 10 & 1 != 0 && size == 0 {
                // one lane, to or from somewhere
                let (imm5, imm4) = (i >> 16 & 31, i >> 11 & 15);
                let s = imm5.trailing_zeros() as usize;
                if s > 3 { return false; }
                let x = (imm5 >> (s + 1)) as u8;
                if u == 1 { self.v(d); self.v(n); self.simd(GET[s]); self.o.push((imm4 >> s) as u8); self.simd(PUT[s]); self.o.push(x); self.putv(d); return true; }
                match imm4 {
                    0 => { self.v(n); self.simd(GET[s]); self.o.push(x); self.simd(SPLAT[s]); self.vput(d, q); }
                    1 => { self.x(n); if s < 3 { self.o.push(0xa7); } self.simd(SPLAT[s]); self.vput(d, q); }
                    3 => { self.v(d); self.x(n); if s < 3 { self.o.push(0xa7); } self.simd(PUT[s]); self.o.push(x); self.putv(d); }
                    5 if s < 3 => { self.v(n); self.simd([21, 24, 27][s]); self.o.push(x); self.o.push(if q { 0xac } else { 0xad }); self.wz(d); }
                    7 => { self.v(n); self.simd(GET[s]); self.o.push(x); if s < 3 { self.o.push(0xad); } self.wz(d); }
                    _ => return false,
                }
                return true;
            }
            if i >> 10 & 3 == 2 && u == 0 {
                // ZIP, UZP, TRN
                if size == 3 && !q { return false; }
                let (e, part, mut p) = (1usize << size, (i >> 14 & 1) as usize, [0u8; 16]);
                let h = ((if q { 16 } else { 8 }) >> size) / 2;
                let mut lane = |to: usize, from: usize| for b in 0..e { p[to * e + b] = (from * e + b) as u8; };
                for k in 0..h {
                    match i >> 12 & 3 { 1 => { lane(k, k * 2 + part); lane(h + k, 16 / e + k * 2 + part); } 2 => { lane(k * 2, k * 2 + part); lane(k * 2 + 1, 16 / e + k * 2 + part); } 3 => { lane(k * 2, k + part * h); lane(k * 2 + 1, 16 / e + k + part * h); } _ => return false }
                }
                self.v(n); self.v(m); self.shuffle(p); self.vput(d, q);
                return true;
            }
            return false;
        }
        if i >> 10 & 1 != 0 {
            let (immh, hb, op) = (i >> 19 & 15, i >> 16 & 127, i >> 11 & 31);
            if immh == 0 {
                // a constant
                let Some((imm, mode)) = super::super::simd::modified(i) else { return false };
                let k = |g: &mut Gen, v: u64| { g.simd(12); g.o.extend(v.to_le_bytes()); g.o.extend(v.to_le_bytes()); };
                match (mode, u) { (2, _) | (0, 0) => k(self, imm), (0, _) => k(self, !imm), (_, 0) => { self.v(d); k(self, imm); self.simd(80); } _ => { self.v(d); k(self, imm); self.simd(79); } }
                self.vput(d, q);
                return true;
            }
            // moved by a constant: `l` to the left, `r` to the right
            let s = 31 - immh.leading_zeros() as usize;
            let bits = 8u32 << s;
            let (l, r) = (hb - bits, 2 * bits - hb);
            if s == 3 && !q { return false; }
            let right = |g: &mut Gen| if u == 0 { g.v(n); g.int(r.min(bits - 1) as i32); g.simd(SHL[s] + 1); } else if r == bits { g.zero(); } else { g.v(n); g.int(r as i32); g.simd(SHL[s] + 2); };
            match op {
                0 => right(self),
                2 => { self.v(d); right(self); self.simd(ADD[s]); }
                10 if u == 0 => { self.v(n); self.int(l as i32); self.simd(SHL[s]); }
                16..=19 if s < 3 => {
                    // `r` for the lanes twice as wide; the last bit that goes is added when rounding
                    let sign = op > 17 && u == 0 || op < 18 && u == 1;
                    let w = SHL[s + 1] + if sign { 1 } else { 2 };
                    if s == 2 && (op > 17 || u == 1) { return false; }
                    self.v(n); self.int(r as i32); self.simd(w);
                    if op & 1 != 0 { self.v(n); self.int(r as i32 - 1); self.simd(w); if s == 2 { self.long(1); } else { self.int(1); } self.simd(SPLAT[s + 1]); self.simd(78); self.simd(ADD[s + 1]); }
                    if op < 18 && u == 0 { self.narrow(d, s, q); } else { self.fit(d, s, if op < 18 { 1 } else { 2 * u }, q); }
                    return true;
                }
                20 if s < 3 => { self.v(n); self.simd([135, 167, 199][s] + q as u32 + 2 * u); self.int(l as i32); self.simd(SHL[s + 1]); self.putv(d); return true; }
                _ => return false,
            }
            self.vput(d, q);
            return true;
        }
        // one lane of m against all of n
        let (op, dbl) = (i >> 12 & 15, size == 3);
        let (mr, x) = match size { 1 => ((i >> 16 & 15) as usize, (i >> 11 & 1) << 2 | i >> 20 & 3), 2 => (m, (i >> 11 & 1) << 1 | i >> 21 & 1), 3 => (m, i >> 11 & 1), _ => return false };
        match (op, u) {
            (8, 0) | (0, 1) | (4, 1) if size < 3 => {
                if op != 8 { self.v(d); }
                self.v(n); self.v(mr); self.simd(GET[size]); self.o.push(x as u8); self.simd(SPLAT[size]); self.simd(MUL[size]);
                if op != 8 { self.simd(if op == 0 { ADD[size] } else { SUB[size] }); }
                self.vput(d, q);
            }
            (2 | 6 | 10, _) if size < 3 => {
                if op != 10 { self.v(d); }
                self.v(n); self.v(mr); self.simd(GET[size]); self.o.push(x as u8); self.simd(SPLAT[size]); self.simd(TIMES[size] + q as u32 + 2 * u);
                if op != 10 { self.simd(if op == 2 { ADD } else { SUB }[size + 1]); }
                self.putv(d);
            }
            (9, 0) if size == 2 || dbl && q => { self.v(n); self.v(mr); self.simd(if dbl { 33 } else { 31 }); self.o.push(x as u8); self.simd(if dbl { 20 } else { 19 }); self.simd(if dbl { 242 } else { 230 }); self.set(VT); self.vres(d, dbl, q); }
            (1, 0) | (5, 0) if dbl && q && super::fused() => { self.v(n); if op == 5 { self.simd(237); } self.v(mr); self.simd(33); self.o.push(x as u8); self.simd(20); self.v(d); self.simd(0x107); self.set(VT); self.vres(d, true, q); }
            (1, 0) | (5, 0) if size == 2 => { self.v(n); if op == 5 { self.simd(225); } self.set(VT); self.v(mr); self.simd(31); self.o.push(x as u8); self.simd(19); self.set(VU); self.v(d); self.set(VW); self.madd(q); self.vres(d, false, q); }
            _ => return false,
        }
        true
    }
}
