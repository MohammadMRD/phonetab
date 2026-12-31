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

impl Gen {
    /// The vector on the stack becomes register d, without its upper half if not `q`
    fn vput(&mut self, d: usize, q: bool) { if !q { self.half(); self.simd(78); } self.putv(d); }
    /// Ones in the lower half
    fn half(&mut self) { self.simd(12); self.o.extend([255; 8]); self.o.extend([0; 8]); }
    /// The same for a result with a point, in VT: if a lane that counts is no number, the interpreter does the instruction
    fn vres(&mut self, d: usize, dbl: bool, q: bool) {
        self.get(VT); self.get(VT); self.simd(if dbl { 72 } else { 66 });
        if !q { self.half(); self.simd(78); }
        self.simd(83); self.bail_if();
        self.get(VT); self.vput(d, q);
    }
    fn shuffle(&mut self, p: [u8; 16]) { self.simd(13); self.o.extend(p); }
    /// Two lanes of a local as doubles: the lower ones, or the upper ones
    fn wide(&mut self, l: u32, hi: bool) { self.get(l); if hi { self.get(l); self.shuffle([8, 9, 10, 11, 12, 13, 14, 15, 8, 9, 10, 11, 12, 13, 14, 15]); } self.simd(95); }
    /// VT * VU + VW in single precision, as exact as the instruction is: with doubles, whose product is exact. A sum right in the middle between
    /// two numbers would be rounded twice: that is for the interpreter.
    fn madd(&mut self, q: bool) {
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
    /// LD1 and ST1 of one register
    pub(super) fn ld1(&mut self, i: u32) -> bool {
        if i & 0xbf20_f000 != 0x0c00_7000 { return false; }
        let (q, n, m) = (i >> 30 & 1, rn(i), rm(i));
        self.sp(n); self.addr();
        self.access_v(3 + q, i >> 22 & 1 != 0, rd(i), 0);
        if i >> 23 & 1 != 0 { self.get(super::TA); if m == 31 { self.long(8 << q) } else { self.x(m) } self.o.push(0x7c); self.put(n); }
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
                // with a point: doubles need the whole register
                _ if dbl && !q => return false,
                (0x1c, _) => { let k = match (u, a) { (0, 0) => 0, (1, 0) => 5, (1, 1) => 3, _ => return false }; self.v(n); self.v(m); self.simd((if dbl { 71 } else { 65 }) + k); }
                (0x19, 0) if !dbl => { self.v(n); if a == 1 { self.simd(225); } self.set(VT); self.v(m); self.set(VU); self.v(d); self.set(VW); self.madd(q); self.vres(d, false, q); return true; }
                _ => {
                    let k = match (op, u, a) { (0x1a, 0, 0) => 4, (0x1a, 0, 1) | (0x1a, 1, 1) => 5, (0x1b, 1, 0) => 6, (0x1f, 1, 0) => 7, (0x1e, 0, 0) => 9, (0x1e, 0, 1) => 8, _ => return false };
                    self.v(n); self.v(m); self.simd((if dbl { 236 } else { 224 }) + k);
                    if (op, u) == (0x1a, 1) { self.simd(if dbl { 236 } else { 224 }); }
                    self.set(VT); self.vres(d, dbl, q);
                    return true;
                }
            }
            self.vput(d, q);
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
                (0x0f, _) if size >= 2 && (q || !dbl) => { self.v(n); self.simd((if dbl { 236 } else { 224 }) + u); }
                (0x1f, 1) if size >= 2 && (q || !dbl) => { self.v(n); self.simd(if dbl { 239 } else { 227 }); self.set(VT); self.vres(d, dbl, q); return true; }
                (0x1d, _) if size == 0 => { self.v(n); self.simd(250 + u); }
                (0x1b, _) if size == 2 => { self.v(n); self.simd(248 + u); }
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
            (9, 0) if size == 2 || dbl && q => { self.v(n); self.v(mr); self.simd(if dbl { 33 } else { 31 }); self.o.push(x as u8); self.simd(if dbl { 20 } else { 19 }); self.simd(if dbl { 242 } else { 230 }); self.set(VT); self.vres(d, dbl, q); }
            (1, 0) | (5, 0) if size == 2 => { self.v(n); if op == 5 { self.simd(225); } self.set(VT); self.v(mr); self.simd(31); self.o.push(x as u8); self.simd(19); self.set(VU); self.v(d); self.set(VW); self.madd(q); self.vres(d, false, q); }
            _ => return false,
        }
        true
    }
}
