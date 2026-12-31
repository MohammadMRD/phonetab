//! AAC sound, low complexity kind, written: what a recorder needs for voice and ordinary music at 24 to 192 kbit/s.
//!
//! Long blocks with a sine window only, so a sharp attack is smeared over its block. Each band of a frame may hold
//! noise in proportion to a power of the sound around it, never less than what the ear cannot hear at all; one number
//! moves all bands at once until the frame fits its share of bits, and what a frame saves the next ones may spend.
//! The state is the last 1024 samples of each channel and the bits saved.
//!
//! ponytail: no short blocks, so the noise of a block with an attack lies before the attack too (some 20 to 27 dB
//! under it at 32 kbit/s; such blocks get more bits instead). Short blocks are the remedy if that is heard. No noise
//! substitution and no shaping of noise in time either. The tables at the end are those of the standard.

const RATES: [u32; 12] = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];
/// No rate has more bands than this
const NB: usize = 51;
/// The largest value of each book; books 1, 2, 5 and 6 hold signed values, the others send the signs apart
const LAV: [i32; 12] = [0, 1, 1, 2, 2, 4, 4, 7, 7, 12, 12, 16];
/// Noise of a band grows with this power of the sound that hides it: 1 would give every band the same distance
/// between sound and noise, 0 the same noise everywhere. Loud bands get more distance, as the ear wants.
const SHAPE: f32 = 0.6;
const FAR: u32 = 1 << 30;

fn signed(c: usize) -> bool { c < 3 || c == 5 || c == 6 }
/// Where a group of four (books 1 to 4) or two values stands in book `c`
fn at(c: usize, v: &[i16]) -> usize { let l = LAV[c]; v.iter().fold(0, |a, x| if signed(c) { a * (2 * l + 1) + *x as i32 + l } else { a * (l + 1) + (x.unsigned_abs() as i32).min(16) }) as usize }
/// The bits a band takes in book `c`
fn bits(v: &[i16], c: usize) -> u32 {
    let mut n: u32 = v.chunks_exact(if c < 5 { 4 } else { 2 }).map(|g| HUF[c][at(c, g)] & 31).sum();
    if !signed(c) { n += v.iter().filter(|x| **x != 0).count() as u32; }
    if c == 11 { n += v.iter().filter(|x| x.unsigned_abs() > 15).map(|x| 2 * x.unsigned_abs().ilog2() - 3).sum::<u32>(); }
    n
}

#[derive(Default)]
struct Bw { d: Vec<u8>, acc: u64, n: u32 }
impl Bw {
    fn put(&mut self, v: u32, n: u32) { self.acc = self.acc << n | v as u64; self.n += n; while self.n >= 8 { self.n -= 8; self.d.push((self.acc >> self.n) as u8); } }
    fn band(&mut self, v: &[i16], c: usize) {
        for g in v.chunks_exact(if c < 5 { 4 } else { 2 }) {
            let h = HUF[c][at(c, g)];
            self.put(h >> 5, h & 31);
            if !signed(c) { for x in g { if *x != 0 { self.put((*x < 0) as u32, 1); } } }
            // A value above 15 follows its code: as many ones as it has bits above five, a zero, and the bits under its top one
            if c == 11 { for x in g { let a = x.unsigned_abs() as u32; if a > 15 { let k = a.ilog2(); self.put((1 << (k - 3)) - 2, k - 3); self.put(a - (1 << k), k); } } }
        }
    }
}

pub struct Enc {
    ri: usize, ch: usize, nb: usize, sb: &'static [u16],
    /// Bits a frame shall have on average, and those saved by the frames before
    avg: f32, res: f32,
    /// Samples of all channels in the frame that is being filled; whether anything was written since the last end
    pos: usize, any: bool,
    win: Vec<f32>, pre: Vec<[f32; 2]>, post: Vec<[f32; 2]>, tw: Vec<[f32; 2]>, rev: Vec<u16>,
    /// 2^(-3/16 (s - 100)): what the 3/4 power of a value is multiplied by under scale factor s
    pw: Vec<f32>,
    /// Per band: the noise nobody hears, how much of a neighbour's sound hides noise here, the bits of four zeros per book
    ath: [f32; NB], up: [f32; NB], dn: [f32; NB], zl: [u32; 12],
    /// Per channel: the last and the new 1024 samples, the spectrum, its 3/4 power, the whole numbers that are sent
    pcm: [Vec<f32>; 2], x: [Vec<f32>; 2], xp: [Vec<f32>; 2], q: [Vec<i16>; 2],
    /// Per band the scale factor that the masking asks for, the one below which nothing is gained, and the lowest that the largest value allows
    base: [[f32; NB]; 2], floor: [[f32; NB]; 2], lim: [[i32; NB]; 2],
    ms: [bool; NB], w: Bw, best: Bw,
}

impl Enc {
    /// rate: one of the 12 rates of AAC (8000 to 96000), ch 1 or 2, bits per second wanted. More than 6144 bits per
    /// channel and frame cannot be, which limits low rates: 8000 Hz to 48 kbit/s per channel.
    pub fn new(rate: u32, ch: u32, bitrate: u32) -> Option<Enc> {
        let ri = RATES.iter().position(|r| *r == rate)?;
        if !(1..=2).contains(&ch) { return None; }
        let (ch, sb): (usize, &'static [u16]) = (ch as usize, match ri { 0 | 1 => &B96, 2 => &B64, 3 | 4 => &B48, 5 => &B32, 6 | 7 => &B24, 8..=10 => &B16, _ => &B8 });
        let avg = (bitrate as f32 * 1024. / rate as f32).clamp(64. * ch as f32, 6144. * ch as f32);
        // The fewer bits a channel has, the less of the height is kept: few tones well beat many badly
        const TOP: [(f32, f32); 8] = [(8., 3000.), (16., 4500.), (24., 6000.), (32., 8000.), (48., 11000.), (64., 14000.), (96., 17000.), (128., 20000.)];
        let k = avg * rate as f32 / 1024e3 / ch as f32;
        let i = TOP.iter().position(|t| t.0 > k).unwrap_or(8).clamp(1, 7);
        let hz = (TOP[i - 1].1 + (k - TOP[i - 1].0) * (TOP[i].1 - TOP[i - 1].1) / (TOP[i].0 - TOP[i - 1].0)).clamp(3000., 20000.);
        let nb = (1..sb.len()).rev().find(|b| sb[*b] as f32 <= hz * 2048. / rate as f32).unwrap_or(1).min(NB);
        let pi = std::f64::consts::PI;
        let turn = |a: f64| [a.cos() as f32, -a.sin() as f32];
        let mid = |b: usize| (sb[b] + sb[b + 1]) as f32 * rate as f32 / 4096.;
        let bark = |b: usize| { let f = mid(b); 13. * (0.00076 * f).atan() + 3.5 * (f / 7500.).powi(2).atan() };
        let (mut ath, mut up, mut dn, mut zl) = ([0f32; NB], [0f32; NB], [0f32; NB], [0u32; 12]);
        for b in 0..nb {
            // The threshold of hearing in quiet, for a full sine at 96 dB, with 10 dB spare for those who turn it up, and
            // not trusted where it rises steeply at the top;
            // a sine of size 1 has the energy 2^20 in this transform
            let f = mid(b).max(20.) / 1000.;
            let db = 3.64 * f.powf(-0.8) - 6.5 * (-0.6 * (f - 3.3).powi(2)).exp() + 0.001 * f.powi(4);
            ath[b] = 1048576. * 10f32.powf((db.min(50.) - 96. - 10.) / 10.) * 32768. * 32768.;
            // Sound hides noise above it at 15 dB per Bark of distance, below it at 30
            if b > 0 { up[b] = 10f32.powf(-1.5 * (bark(b) - bark(b - 1))); dn[b - 1] = 10f32.powf(-3. * (bark(b) - bark(b - 1))); }
        }
        for c in 1..12 { zl[c] = (HUF[c][at(c, &[0i16; 4][..if c < 5 { 4 } else { 2 }])] & 31) * if c < 5 { 1 } else { 2 }; }
        let v = |n: usize| [vec![0f32; n], vec![0f32; n]];
        Some(Enc {
            ri, ch, nb, sb, avg, res: (6144. * ch as f32 - avg).min(4. * avg) / 2., pos: 0, any: false,
            win: (0..1024).map(|n| (pi * (n as f64 + 0.5) / 2048.).sin() as f32).collect(),
            pre: (0..512).map(|n| turn(pi * n as f64 / 1024.)).collect(),
            post: (0..512).map(|k| turn(pi * (4 * k + 1) as f64 / 4096.).map(|v| 2. * v)).collect(),
            tw: (0..256).map(|j| turn(pi * j as f64 / 256.)).collect(),
            rev: (0..512u16).map(|i| i.reverse_bits() >> 7).collect(),
            pw: (0..256).map(|s| 2f64.powf(-0.1875 * (s as f64 - 100.)) as f32).collect(),
            ath, up, dn, zl, pcm: v(2048), x: v(1024), xp: v(1024), q: [vec![0; 1024], vec![0; 1024]],
            base: [[0.; NB]; 2], floor: [[0.; NB]; 2], lim: [[0; NB]; 2], ms: [false; NB], w: Bw::default(), best: Bw::default(),
        })
    }

    /// AudioSpecificConfig (csd-0): low complexity, the rate, the channels
    pub fn config(&self) -> [u8; 2] { (2u16 << 11 | (self.ri as u16) << 7 | (self.ch as u16) << 3).to_be_bytes() }

    /// 7 bytes of an ADTS header for a unit of n bytes
    pub fn adts(&self, n: usize) -> [u8; 7] { let n = n + 7; [0xff, 0xf1, 0x40 | (self.ri as u8) << 2, (self.ch as u8) << 6 | (n >> 11) as u8, (n >> 3) as u8, (n << 5) as u8 | 0x1f, 0xfc] }

    /// Interleaved samples in, in pieces of any size; `out` gets each finished access unit (a raw data block with
    /// its end mark, no ADTS header) of 1024 samples per channel. The sound comes out of a decoder 1024 samples late.
    pub fn push(&mut self, pcm: &[i16], out: &mut dyn FnMut(&[u8])) {
        for s in pcm {
            self.pcm[self.pos % self.ch][1024 + self.pos / self.ch] = *s as f32;
            self.pos += 1;
            if self.pos == 1024 * self.ch { self.frame(out); }
        }
    }

    /// What is left, padded with silence, and one more unit, for a block is whole only with the half of the next
    pub fn end(&mut self, out: &mut dyn FnMut(&[u8])) {
        for k in 0..2 {
            if if k == 0 { self.pos == 0 } else { !self.any } { continue; }
            while self.pos < 1024 * self.ch { self.pcm[self.pos % self.ch][1024 + self.pos / self.ch] = 0.; self.pos += 1; }
            self.frame(out);
        }
        self.any = false;
    }

    /// The 1024 new samples of each channel become one access unit
    fn frame(&mut self, out: &mut dyn FnMut(&[u8])) {
        let (ch, nb, sb) = (self.ch, self.nb, self.sb);
        let band = |b: usize| sb[b] as usize..sb[b + 1] as usize;
        let (mut e, mut m) = ([[0f32; NB]; 2], [[0f32; NB]; 2]);
        for c in 0..ch {
            self.mdct(c);
            for b in 0..nb { e[c][b] = self.x[c][band(b)].iter().map(|v| v * v).sum(); }
            // What hides noise in a band: its own sound, or what spreads from the neighbours
            m[c] = e[c];
            for b in 1..nb { m[c][b] = m[c][b].max(m[c][b - 1] * self.up[b]); }
            for b in (1..nb).rev() { m[c][b - 1] = m[c][b - 1].max(m[c][b] * self.dn[b - 1]); }
        }
        self.ms = [false; NB];
        if ch == 2 {
            let (l, r) = self.x.split_at_mut(1);
            for b in 0..nb {
                let (em, es) = l[0][band(b)].iter().zip(&r[0][band(b)]).fold((0f32, 0f32), |a, (p, q)| (a.0 + (p + q) * (p + q), a.1 + (p - q) * (p - q)));
                // Half the sum and half the difference instead of left and right, where one of them is much the smaller.
                // Noise in either lands in both channels, so both may have half of what the weaker channel hides.
                if em.min(es) * 0.25 < 0.3 * e[0][b].min(e[1][b]) {
                    self.ms[b] = true;
                    for (p, q) in l[0][band(b)].iter_mut().zip(&mut r[0][band(b)]) { (*p, *q) = ((*p + *q) * 0.5, (*p - *q) * 0.5); }
                    m[0][b] = m[0][b].min(m[1][b]) * 0.5;
                    m[1][b] = m[0][b];
                }
            }
        }
        // `g` between lo, where every band has all it can use, and hi, where every band is zero
        let (mut lo, mut hi) = (i32::MAX, i32::MIN);
        for c in 0..ch {
            for b in 0..nb {
                let (mut s, mut top) = (0f32, 0f32);
                for (x, p) in self.x[c][band(b)].iter().zip(&mut self.xp[c][band(b)]) { let r = x.abs().sqrt(); s += r; *p = r * r.sqrt(); top = top.max(x.abs()); }
                // Nothing there: a factor under which all is zero
                (self.base[c][b], self.floor[c][b], self.lim[c][b]) = (0., 255., 255);
                if top < 0.5 { continue; }
                // A step q leaves the noise 4/27 q^1.5 times the sum of the square roots of the values, for the
                // rounding is done on their 3/4 power; the scale factor is 100 + 4 log2 q
                let (w, f) = ((sb[b + 1] - sb[b]) as f32, |n: f32| 100. + 8. / 3. * (6.75 * n / s).log2());
                self.base[c][b] = f(w * (m[c][b] / w).powf(SHAPE));
                // Finer than the threshold of hearing, or than the 16 bits of the samples, is of no use
                self.floor[c][b] = f(self.ath[b].max(170. * w));
                // No value above 8191 can be written
                self.lim[c][b] = (101. + 4. * (top / 165113.).log2()).ceil().clamp(0., 255.) as i32;
                lo = lo.min((self.floor[c][b] - self.base[c][b]).floor() as i32);
                hi = hi.max((104. + 4. * (2. * top).log2() - self.base[c][b]).ceil() as i32);
            }
        }
        if lo > hi { (lo, hi) = (0, 0); }
        // The share of this frame: the average, a little more or less to keep the savings half full, and most of the
        // savings where the sound sets in: the noise of a block lies over all of it, so before the attack too, where
        // nothing hides it. Never more than a decoder must hold.
        let full = (6144. * ch as f32 - self.avg).min(4. * self.avg);
        let mut part = [0f32; 16];
        for c in 0..ch { for (i, p) in self.pcm[c].chunks_exact(128).enumerate() { part[i] += p.iter().map(|v| v * v).sum::<f32>(); } }
        let attack = (1..16).any(|i| part[i] > 10. * part[..i].iter().sum::<f32>() / i as f32 + 1e6);
        let budget = ((self.avg + if attack { self.res * 0.6 } else { (self.res - full / 2.) * 0.2 }) as usize).min(6144 * ch);
        self.pack(lo);
        if self.w.d.len() * 8 > budget {
            let (mut fit, mut l, mut h) = (false, lo, hi);
            while h - l > 1 {
                let g = l + (h - l) / 2;
                self.pack(g);
                if self.w.d.len() * 8 <= budget { h = g; fit = true; std::mem::swap(&mut self.w, &mut self.best); } else { l = g; }
            }
            if fit { std::mem::swap(&mut self.w, &mut self.best); } else { self.pack(h); }
            if self.w.d.len() * 8 > 6144 * ch { self.pack(1 << 20); }
        }
        self.res = (self.res + self.avg - (self.w.d.len() * 8) as f32).clamp(0., full);
        out(&self.w.d);
        for c in 0..ch { self.pcm[c].copy_within(1024.., 0); }
        (self.pos, self.any) = (0, true);
    }

    /// The 2048 samples of a channel under the window become 1024 lines: folded to 1024, which a transform of 512
    /// complex numbers turns, with a twist before and after. Scaled so that a decoder gives back the size of the samples.
    fn mdct(&mut self, c: usize) {
        let (z, w) = (&self.pcm[c], &self.win);
        let (mut u, mut t) = ([0f32; 1024], [[0f32; 2]; 512]);
        for n in 0..512 {
            u[n] = -z[1535 - n] * w[512 + n] - z[1536 + n] * w[511 - n];
            u[512 + n] = z[n] * w[n] - z[1023 - n] * w[1023 - n];
        }
        for n in 0..512 { let (a, b, [p, q]) = (u[2 * n], u[1023 - 2 * n], self.pre[n]); t[self.rev[n] as usize] = [a * p - b * q, a * q + b * p]; }
        let mut len = 2;
        while len <= 512 {
            for i in (0..512).step_by(len) {
                for j in 0..len / 2 {
                    let ([p, q], a, b) = (self.tw[j * (512 / len)], t[i + j], t[i + j + len / 2]);
                    let v = [b[0] * p - b[1] * q, b[0] * q + b[1] * p];
                    t[i + j] = [a[0] + v[0], a[1] + v[1]];
                    t[i + j + len / 2] = [a[0] - v[0], a[1] - v[1]];
                }
            }
            len *= 2;
        }
        let x = &mut self.x[c];
        for k in 0..512 { let ([a, b], [p, q]) = (t[k], self.post[k]); x[2 * k] = a * p - b * q; x[1023 - 2 * k] = -(a * q + b * p); }
    }

    /// The band becomes whole numbers under scale factor `s`; says the largest
    fn quant(&mut self, c: usize, b: usize, s: i32) -> i32 {
        let (k, r, mut top) = (self.pw[s as usize], self.sb[b] as usize..self.sb[b + 1] as usize, 0);
        for ((q, p), x) in self.q[c][r.clone()].iter_mut().zip(&self.xp[c][r.clone()]).zip(&self.x[c][r]) {
            let v = ((p * k + 0.4054) as i32).min(8191);
            top = top.max(v);
            *q = if *x < 0. { -v } else { v } as i16;
        }
        top
    }

    /// Writes the frame into `w` with all scale factors moved by `g`: the larger, the fewer bits
    fn pack(&mut self, g: i32) {
        let (ch, nb, sb) = (self.ch, self.nb, self.sb);
        let (mut sf, mut top) = ([[0i32; NB]; 2], [[0i32; NB]; 2]);
        for c in 0..ch {
            let mut hi = 0;
            for b in 0..nb {
                sf[c][b] = ((self.base[c][b] + g as f32).max(self.floor[c][b]) as i32).clamp(self.lim[c][b], 255);
                top[c][b] = self.quant(c, b, sf[c][b]);
                if top[c][b] > 0 { hi = hi.max(sf[c][b]); }
            }
            // A scale factor is sent as its distance from the one before, 60 at most: the finest bands give way
            for b in 0..nb { if top[c][b] > 0 && sf[c][b] < hi - 60 { sf[c][b] = hi - 60; top[c][b] = self.quant(c, b, hi - 60); } }
        }
        let w = &mut self.w;
        w.d.clear();
        w.n = 0;
        // One window, long, sine shaped, so many bands, no prediction
        let info = (nb as u32) << 1;
        if ch == 2 {
            w.put(0x21, 8); // a pair with its windows in common
            w.put(info, 11);
            let any = self.ms[..nb].contains(&true);
            w.put(any as u32, 2);
            if any { for b in 0..nb { w.put(self.ms[b] as u32, 1); } }
        } else { w.put(0, 7); }
        for c in 0..ch {
            // Which book for which band: the cheapest way through all bands, where each change of book costs the 9 bits of a new section
            let (mut dp, mut from, mut cb) = ([0u32; 12], [[0u8; 12]; NB], [0usize; NB]);
            for b in 0..nb {
                let v = &self.q[c][sb[b] as usize..sb[b + 1] as usize];
                let first = match top[c][b] { 0 => 0, 1 => 1, 2 => 3, 3..=4 => 5, 5..=7 => 7, 8..=12 => 9, _ => 11 };
                let (bi, bv) = if b == 0 { (0, 0) } else { (0..12).map(|k| (k, dp[k])).min_by_key(|k| k.1).unwrap() };
                let mut nd = [FAR; 12];
                for k in first..12 {
                    let own = if top[c][b] == 0 { self.zl[k] * v.len() as u32 / 4 } else { bits(v, k) };
                    if b > 0 && dp[k] <= bv + 9 { nd[k] = dp[k] + own; from[b][k] = k as u8; } else { nd[k] = bv + 9 + own; from[b][k] = bi as u8; }
                }
                dp = nd;
            }
            cb[nb - 1] = (0..12).min_by_key(|k| dp[*k]).unwrap();
            for b in (1..nb).rev() { cb[b - 1] = from[b][cb[b]] as usize; }
            let gain = (0..nb).find(|b| top[c][*b] > 0).map_or(0, |b| sf[c][b]);
            w.put(gain as u32, 8);
            if ch == 1 { w.put(info, 11); }
            let mut b = 0;
            while b < nb {
                let n = (b..nb).take_while(|k| cb[*k] == cb[b]).count();
                w.put(cb[b] as u32, 4);
                // 31 says that the length goes on
                for _ in 0..n / 31 { w.put(31, 5); }
                w.put((n % 31) as u32, 5);
                b += n;
            }
            // A band of zeros inside a section repeats the factor before it, which is the shortest code
            let mut last = gain;
            for b in 0..nb { if cb[b] != 0 { let s = if top[c][b] > 0 { sf[c][b] } else { last }; let h = HUF[0][(s - last + 60) as usize]; w.put(h >> 5, h & 31); last = s; } }
            w.put(0, 3); // no pulses, no shaping of noise in time, no gain control
            for b in 0..nb { if cb[b] != 0 { w.band(&self.q[c][sb[b] as usize..sb[b + 1] as usize], cb[b]); } }
        }
        w.put(7, 3);
        if w.n > 0 { w.put(0, 8 - w.n); }
    }
}

static B96: [u16; 42] = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 64, 72, 80, 88, 96, 108, 120, 132, 144, 156, 172, 188, 212, 240, 276, 320, 384, 448, 512, 576, 640, 704, 768, 832, 896, 960, 1024];
static B64: [u16; 48] = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 64, 72, 80, 88, 100, 112, 124, 140, 156, 172, 192, 216, 240, 268, 304, 344, 384, 424, 464, 504, 544, 584, 624, 664, 704, 744, 784, 824, 864, 904, 944, 984, 1024];
static B48: [u16; 50] = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 88, 96, 108, 120, 132, 144, 160, 176, 196, 216, 240, 264, 292, 320, 352, 384, 416, 448, 480, 512, 544, 576, 608, 640, 672, 704, 736, 768, 800, 832, 864, 896, 928, 1024];
static B32: [u16; 52] = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 88, 96, 108, 120, 132, 144, 160, 176, 196, 216, 240, 264, 292, 320, 352, 384, 416, 448, 480, 512, 544, 576, 608, 640, 672, 704, 736, 768, 800, 832, 864, 896, 928, 960, 992, 1024];
static B24: [u16; 48] = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 52, 60, 68, 76, 84, 92, 100, 108, 116, 124, 136, 148, 160, 172, 188, 204, 220, 240, 260, 284, 308, 336, 364, 396, 432, 468, 508, 552, 600, 652, 704, 768, 832, 896, 960, 1024];
static B16: [u16; 44] = [0, 8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 100, 112, 124, 136, 148, 160, 172, 184, 196, 212, 228, 244, 260, 280, 300, 320, 344, 368, 396, 424, 456, 492, 532, 572, 616, 664, 716, 772, 832, 896, 960, 1024];
static B8: [u16; 41] = [0, 12, 24, 36, 48, 60, 72, 84, 96, 108, 120, 132, 144, 156, 172, 188, 204, 220, 236, 252, 268, 288, 308, 328, 348, 372, 396, 420, 448, 476, 508, 544, 580, 620, 664, 712, 764, 820, 880, 944, 1024];
/// The codes of the standard: the book of the scale factors, then the eleven of the values. Each is code << 5 | length.
static HUF: [&[u32]; 12] = [
    &[
        0x7ffd12, 0x7ffcd2, 0x7ffcf2, 0x7ffcb2, 0xfffeb3, 0xfffe33, 0xfffdb3, 0xfffed3, 0xfffdd3, 0xfffdf3, 0xfffe13, 0xffff93, 0xffffb3, 0xfffff3, 0xffffd3, 0xfffef3, 0xffff13, 0xffff73, 0xffff33,
        0x7ffc92, 0xffff53, 0x7ffc72, 0x3ffdf1, 0x3ffe11, 0x1ffeb0, 0x3ffdd1, 0x1ffe50, 0x1ffe70, 0x1ffe90, 0x1ffe30, 0xffecf, 0xffeef, 0x7ff2e, 0x7feae, 0x7feee, 0x7fe6e, 0x7fece, 0x7fe4e, 0x3feed,
        0x3fead, 0x1ff2c, 0x1feec, 0x1fecc, 0xff2b, 0x1fe8c, 0xff0b, 0x7f2a, 0x7eea, 0x7eaa, 0x3f09, 0x3ee9, 0x1f48, 0x1f08, 0x1ec8, 0xf27, 0x746, 0x706, 0x345, 0x164, 0x83, 0x1, 0x144, 0x184, 0x365,
        0x726, 0x766, 0xf07, 0xf47, 0x1ee8, 0x1f28, 0x3ec9, 0x3f29, 0x7e8a, 0x7eca, 0x7f0a, 0xfeab, 0xfe8b, 0xfecb, 0xfeeb, 0x1feac, 0x1ff0c, 0x3fe8d, 0x3fecd, 0x3ff0d, 0x7ff0e, 0x7fe8e, 0x1ffe10,
        0xffe8f, 0x1ffed0, 0xffeaf, 0x7ffc52, 0xfffb33, 0xfffb53, 0xfffb73, 0xfffb93, 0xfffbb3, 0xfffbd3, 0xfffb13, 0xfffa53, 0xfffa73, 0xfffa93, 0xfffab3, 0xfffad3, 0xfffe53, 0xfffbf3, 0xfffcf3,
        0xfffd13, 0xfffd33, 0xfffd53, 0xfffd73, 0xfffcd3, 0xfffc13, 0xfffc33, 0xfffc53, 0xfffc73, 0xfffc93, 0xfffcb3, 0xfffaf3, 0xfffd93, 0xfffe93, 0xfffe73,
    ],
    &[
        0xff0b, 0x3e29, 0xffab, 0x7eaa, 0xd07, 0x7e0a, 0xfeeb, 0x3d89, 0xfeab, 0x7e2a, 0xe47, 0x7e8a, 0xe87, 0x225, 0xec7, 0x3d69, 0xd87, 0x7eca, 0xff8b, 0x3c29, 0xfe2b, 0x3e09, 0xc27, 0x3ec9,
        0xfe4b, 0x3d49, 0xff6b, 0x3e49, 0xd27, 0x3da9, 0xee7, 0x2e5, 0xde7, 0x3cc9, 0xc87, 0x3ca9, 0xce7, 0x2a5, 0xc47, 0x245, 0x1, 0x285, 0xca7, 0x2c5, 0xda7, 0x3d29, 0xc67, 0x3c89, 0xd67, 0x265,
        0xe27, 0x3c69, 0xe07, 0x3e69, 0xffcb, 0x3ce9, 0xfe6b, 0x3de9, 0xc07, 0x3dc9, 0xfe0b, 0x3c49, 0xff4b, 0x7e6a, 0xd47, 0x3d09, 0xea7, 0x205, 0xe67, 0x3e89, 0xdc7, 0x7eea, 0xfecb, 0x3c09, 0xff2b,
        0x7e4a, 0xcc7, 0x3ea9, 0xffeb, 0x3ee9, 0xfe8b,
    ],
    &[
        0x3e69, 0xde7, 0x3fa9, 0x1d68, 0x466, 0x1d48, 0x3ee9, 0x1d08, 0x3f49, 0x1e48, 0x5a6, 0xe07, 0x406, 0xc5, 0x566, 0xdc7, 0x506, 0x1d28, 0x3f29, 0xcc7, 0x1f08, 0x1ce8, 0x366, 0x1e28, 0x3e89,
        0xd67, 0x3ea9, 0x1d88, 0x546, 0xd87, 0x586, 0x145, 0x4e6, 0xce7, 0x346, 0x1ea8, 0x486, 0x105, 0x3e6, 0x125, 0x3, 0xe5, 0x3a6, 0x165, 0x606, 0x1de8, 0x386, 0xc87, 0x3c6, 0x185, 0x526, 0x1e68,
        0x5e6, 0x1e08, 0x3f89, 0xe27, 0x3e49, 0x1e88, 0x426, 0x1cc8, 0x1ee8, 0xd07, 0x3f09, 0x1dc8, 0x446, 0xca7, 0x626, 0x44, 0x4c6, 0x1da8, 0x4a6, 0xd47, 0x3f69, 0xe47, 0x3fc9, 0xd27, 0x5c6,
        0x1ec8, 0x3fe9, 0xda7, 0x3ec9,
    ],
    &[
        0x1, 0x124, 0x1de8, 0x164, 0x325, 0x1e08, 0x3d69, 0x3cc9, 0x7e4a, 0x144, 0x6a6, 0x3de9, 0x686, 0x6e6, 0x3d29, 0x3da9, 0x3ce9, 0x7e6a, 0x3dc9, 0x7daa, 0x3ff4d, 0x3d89, 0x3e49, 0xff2b, 0xff0b,
        0x7f0a, 0x1ff0c, 0x104, 0x706, 0x7eca, 0x6c6, 0xea7, 0x7e2a, 0x7d6a, 0x7d8a, 0x1fe8c, 0x305, 0xec7, 0xfe8b, 0x726, 0xe87, 0x7dea, 0x3e69, 0x3e89, 0xfecb, 0x3d09, 0x7d4a, 0x3ff8d, 0x1e48,
        0x3e29, 0x1ff6c, 0x7eaa, 0xfe6b, 0x1ff8c, 0x1dc8, 0x7eea, 0xfffcf, 0x3e09, 0xfeab, 0xfffaf, 0x3ff6d, 0x7ff4e, 0x1ffff0, 0x1e28, 0x7e0a, 0x7ff8e, 0x3d49, 0x7dca, 0x7ff6e, 0x1fecc, 0x1ff4c,
        0xfff8f, 0xfe4b, 0x1feac, 0x1fffd0, 0x7e8a, 0xfeeb, 0xfff6f, 0x1feec, 0x1ff2c, 0xfff4f,
    ],
    &[
        0xe4, 0x2c5, 0x1ec8, 0x305, 0x104, 0x1de8, 0x3de9, 0x1e68, 0xff0b, 0x325, 0x2e5, 0x1da8, 0x2a5, 0x24, 0x1c48, 0x1e08, 0xe07, 0x7e0a, 0x3dc9, 0x1e28, 0xff4b, 0x1dc8, 0x1c88, 0x7e4a, 0xfecb,
        0x7dea, 0xffab, 0xa4, 0x285, 0x1e48, 0x124, 0x84, 0x1ca8, 0x1e88, 0x1d08, 0x7e8a, 0xc4, 0x44, 0x1ce8, 0x64, 0x4, 0xd67, 0x1c68, 0xd27, 0x3e69, 0x1d68, 0x1cc8, 0x7eca, 0xdc7, 0xd47, 0x3e89,
        0x7d8a, 0x3e09, 0x7f2a, 0x1ea8, 0x1d88, 0xff6b, 0x1d48, 0xde7, 0x7eea, 0xff2b, 0x7e6a, 0x1ffec, 0x1d28, 0xda7, 0x7f0a, 0xd87, 0xd07, 0x3ea9, 0x7dca, 0x3e49, 0xfe8b, 0xfeeb, 0x7e2a, 0x1ffcc,
        0x7daa, 0x3e29, 0xfeab, 0xffcb, 0x7eaa, 0xff8b,
    ],
    &[
        0x3ffed, 0x1feec, 0xfe8b, 0xfd0b, 0x7e2a, 0xfdcb, 0xff2b, 0x1ff0c, 0x3ffad, 0x1ffac, 0xfe2b, 0x7d0a, 0x3d09, 0x1e08, 0x3d89, 0x7dca, 0xfe4b, 0x1ff4c, 0x1fe8c, 0x7dea, 0x3e49, 0x1d08, 0xe07,
        0x1d88, 0x3e09, 0x7d4a, 0xfe6b, 0xfd6b, 0x3d69, 0x1d48, 0x345, 0x104, 0x325, 0x1dc8, 0x3de9, 0xfdab, 0x7e0a, 0x1e48, 0xe67, 0x164, 0x1, 0x144, 0xe27, 0x1e68, 0xfd2b, 0xfdeb, 0x3dc9, 0x1de8,
        0x305, 0x124, 0x365, 0x1d68, 0x3d29, 0xfd8b, 0xfecb, 0x7d6a, 0x3e69, 0x1da8, 0xe47, 0x1d28, 0x3e29, 0x7daa, 0xfeeb, 0x1fecc, 0xfe0b, 0x7d2a, 0x3da9, 0x1e28, 0x3d49, 0x7d8a, 0xff0b, 0x1ff2c,
        0x3ff8d, 0x1ff8c, 0x1feac, 0xfd4b, 0x7e6a, 0x7e4a, 0xfeab, 0x1ff6c, 0x3ffcd,
    ],
    &[
        0xffcb, 0x7faa, 0x3e29, 0x3d69, 0x3e89, 0x3d49, 0x3e09, 0x7f8a, 0xffab, 0x7eca, 0x3ca9, 0x1d48, 0xd87, 0xe27, 0xd07, 0x1e08, 0x3cc9, 0x7eea, 0x3e69, 0x1de8, 0x646, 0x4e6, 0x506, 0x4c6, 0x626,
        0x1d68, 0x3ee9, 0x3d09, 0xde7, 0x5c6, 0x104, 0x84, 0xc4, 0x526, 0xd67, 0x3dc9, 0x3de9, 0xe47, 0x5a6, 0x44, 0x4, 0x64, 0x5e6, 0xe67, 0x3f49, 0x3ce9, 0xdc7, 0x566, 0xe4, 0x24, 0xa4, 0x586,
        0xda7, 0x3d89, 0x3f29, 0x1dc8, 0x606, 0x486, 0x546, 0x4a6, 0x666, 0x1d88, 0x3e49, 0x7f0a, 0x3c89, 0x1da8, 0xd47, 0xe07, 0xd27, 0xe87, 0x1e28, 0x7f4a, 0xffeb, 0x7f2a, 0x3ec9, 0x3da9, 0x3f09,
        0x3d29, 0x3ea9, 0x7f6a, 0xff8b,
    ],
    &[
        0x1, 0xa3, 0x6e6, 0xe87, 0x1e48, 0x3d69, 0x7daa, 0xfeeb, 0x83, 0x184, 0x6a6, 0xe27, 0x1d88, 0x1dc8, 0x3dc9, 0x3ea9, 0x6c6, 0x686, 0xe47, 0x1d48, 0x1e28, 0x3d29, 0x3e69, 0x7eaa, 0xe67, 0xe07,
        0x1d68, 0x1e08, 0x3e29, 0x3e09, 0x7d8a, 0x7f4a, 0x1e68, 0x1da8, 0x3d09, 0x3de9, 0x7dea, 0x7e2a, 0x7f2a, 0xff6b, 0x3da9, 0x1de8, 0x3d49, 0x3e49, 0x7e6a, 0x7f0a, 0xff2b, 0xff8b, 0x7dca, 0x3d89,
        0x3e89, 0x7e8a, 0x7eea, 0xff0b, 0x1ffac, 0x1ffcc, 0xfecb, 0x7e0a, 0x7e4a, 0x7eca, 0xff4b, 0xffab, 0x1ff8c, 0x1ffec,
    ],
    &[
        0x1c5, 0xa4, 0x205, 0x606, 0xde7, 0x1e28, 0x3f49, 0x7fca, 0x64, 0x3, 0x84, 0x245, 0x586, 0xd47, 0xea7, 0x1f08, 0x1e5, 0x44, 0xc4, 0x285, 0x5c6, 0xd27, 0xe47, 0x1ea8, 0x5e6, 0x225, 0x265,
        0x546, 0x646, 0xd87, 0x1d88, 0x1f48, 0xe27, 0x566, 0x5a6, 0x626, 0xda7, 0xe07, 0x1e48, 0x3f29, 0x1de8, 0xd07, 0x666, 0xd67, 0xdc7, 0x1dc8, 0x1f28, 0x7f8a, 0x3f09, 0xe87, 0xe67, 0x1da8,
        0x1e08, 0x1ec8, 0x3ec9, 0x3fa9, 0x7faa, 0x1e68, 0x1e88, 0x1ee8, 0x3ee9, 0x3f69, 0x3f89, 0x7fea,
    ],
    &[
        0x1, 0xa3, 0x6e6, 0x1ce8, 0x3bc9, 0x79ca, 0x7b2a, 0xf90b, 0xf9ab, 0x1f90c, 0x1fbac, 0x3fc8d, 0x3fd8d, 0x83, 0x184, 0x6a6, 0xe47, 0x1d48, 0x1da8, 0x3c49, 0x7a2a, 0x7a6a, 0x7c0a, 0xfb0b,
        0x1f9ec, 0x1faac, 0x6c6, 0x686, 0xe27, 0x1d08, 0x1d88, 0x3c29, 0x79ea, 0x7baa, 0x7b6a, 0xfa0b, 0x1f8ec, 0x1fa8c, 0x1fc8c, 0x1cc8, 0xe07, 0x1d28, 0x3ba9, 0x3c69, 0x7a4a, 0x7b8a, 0xf98b,
        0xf94b, 0xfbcb, 0x1fb0c, 0x1fd4c, 0x3fb6d, 0x3be9, 0x1d68, 0x3b89, 0x3cc9, 0x7aaa, 0x7bca, 0xf96b, 0xfbab, 0xfb8b, 0x1f9ac, 0x1fc4c, 0x1fcec, 0x3fc2d, 0x7a0a, 0x3c09, 0x3c89, 0x7aca, 0xf8ab,
        0xfa2b, 0xfb6b, 0x1fa4c, 0xfc0b, 0x1fb2c, 0x1fd6c, 0x3fc6d, 0x3fd2d, 0xf88b, 0x3ca9, 0x7aea, 0xf8cb, 0xf9eb, 0xfb4b, 0x1f96c, 0x1fb4c, 0x1fc6c, 0x1fd2c, 0x3fccd, 0x3fe6d, 0x3feed, 0xfa6b,
        0x7b0a, 0x7c2a, 0xfa8b, 0xfb2b, 0x1fa6c, 0x1fbcc, 0x3fbad, 0x3fb2d, 0x3fc4d, 0x3fd4d, 0x3fe2d, 0x3fecd, 0xfa4b, 0x7a8a, 0x7b4a, 0xf8eb, 0xfaeb, 0xfc4b, 0x1f9cc, 0x1fb6c, 0x3fb0d, 0x3fdcd,
        0x7fe0e, 0x3fe8d, 0x7fe4e, 0xfc2b, 0x7bea, 0xf92b, 0xfacb, 0x1f94c, 0x1fa0c, 0x1fcac, 0x1fccc, 0x3fd6d, 0x3fded, 0x7fe6e, 0x7fe8e, 0x7feae, 0x1fc0c, 0xf9cb, 0xfaab, 0x1f8cc, 0x1fa2c, 0x1fc2c,
        0x3fc0d, 0x3fd0d, 0x3fe0d, 0x7fe2e, 0x7ff0e, 0x7fece, 0xfff8f, 0x1fd0c, 0xfbeb, 0x1f92c, 0x1faec, 0x1fb8c, 0x3fb8d, 0x3fbed, 0x3fdad, 0x3fead, 0x7ff2e, 0x7ff6e, 0xfffaf, 0xfffcf, 0x3fced,
        0x1f98c, 0x1facc, 0x1fbec, 0x3fbcd, 0x3fb4d, 0x3fcad, 0x3fe4d, 0x7ff4e, 0x7feee, 0x7ff8e, 0x7ffae, 0xfffef,
    ],
    &[
        0x446, 0x105, 0x3a6, 0x4c6, 0xbe7, 0x1a68, 0x39e9, 0x7a0a, 0x7aea, 0x7daa, 0xfe0b, 0xfecb, 0x1ffac, 0xe5, 0x4, 0x24, 0x125, 0x406, 0xa87, 0xc07, 0x1aa8, 0x1b88, 0x3a89, 0x79aa, 0x7bca,
        0xfceb, 0x386, 0x44, 0xc5, 0x185, 0x3c6, 0x506, 0xb67, 0x19a8, 0x1b28, 0x39c9, 0x3b89, 0x7b2a, 0x7e2a, 0x4a6, 0x165, 0x145, 0x1a5, 0x486, 0xae7, 0xc27, 0x1988, 0x1ba8, 0x3989, 0x3bc9, 0x7a6a,
        0x7cea, 0xba7, 0x426, 0x3e6, 0x466, 0x4e6, 0xb27, 0xc87, 0x1b08, 0x1be8, 0x3a49, 0x3c49, 0x7baa, 0x7dca, 0x1a28, 0xaa7, 0x526, 0xac7, 0xb07, 0xc47, 0x19c8, 0x1c08, 0x1c48, 0x3b49, 0x7a8a,
        0x7c6a, 0xfd6b, 0x3929, 0xbc7, 0xb47, 0xb87, 0xc67, 0x1948, 0x1b48, 0x38e9, 0x3949, 0x3c09, 0x7b6a, 0x7d0a, 0xfd8b, 0x3c69, 0x1a48, 0x1968, 0x1a08, 0x1ae8, 0x1b68, 0x38c9, 0x3aa9, 0x3b09,
        0x794a, 0x7b4a, 0xfd4b, 0xfe2b, 0x3c29, 0x1a88, 0x19e8, 0x1ac8, 0x1bc8, 0x1c28, 0x3a09, 0x3ac9, 0x7a2a, 0x7aaa, 0x7e4a, 0xfdcb, 0xff6b, 0x7d2a, 0x39a9, 0x3909, 0x3969, 0x3a29, 0x3ae9, 0x3be9,
        0x79ea, 0x7c0a, 0x7dea, 0xfccb, 0xff0b, 0x1ff4c, 0x7d6a, 0x3ba9, 0x3a69, 0x3b29, 0x3b69, 0x7a4a, 0x798a, 0x7b8a, 0x7d4a, 0xfdab, 0xfe6b, 0xff2b, 0x1ff2c, 0xfe4b, 0x79ca, 0x3c89, 0x796a,
        0x7b0a, 0x7aca, 0x7c4a, 0x7caa, 0xfd0b, 0xfe8b, 0xfeab, 0xfeeb, 0x1ff6c, 0xff4b, 0x7d8a, 0x7bea, 0x7c2a, 0x7c8a, 0x7cca, 0x7e0a, 0xfd2b, 0xfdeb, 0x1ff0c, 0x1ffcc, 0x1ff8c, 0x1ffec,
    ],
    &[
        0x4, 0xc5, 0x326, 0x7a7, 0x1388, 0x18c8, 0x34e9, 0x720a, 0x784a, 0x7bea, 0xfccb, 0xfe6b, 0x1ff6c, 0xfd8b, 0x1ff4c, 0x1ffcc, 0x71ca, 0xa5, 0x24, 0x105, 0x286, 0x6e7, 0x847, 0x1248, 0x15e8,
        0x3229, 0x34a9, 0x36a9, 0x73ca, 0x780a, 0x744a, 0x79aa, 0xfacb, 0x15c8, 0x2e6, 0xe5, 0x125, 0x306, 0x727, 0x807, 0x11c8, 0x1468, 0x1708, 0x3329, 0x3589, 0x3829, 0x762a, 0x72ca, 0x77ca,
        0x794a, 0x13a8, 0x787, 0x2a6, 0x2c6, 0x346, 0x767, 0x887, 0x1228, 0x14a8, 0x17c8, 0x32c9, 0x35c9, 0x3729, 0x742a, 0x722a, 0x74aa, 0x7aaa, 0x1288, 0x1348, 0x6c7, 0x707, 0x747, 0x827, 0x1188,
        0x1368, 0x1608, 0x1868, 0x33c9, 0x3569, 0x3789, 0x73ea, 0x71ea, 0x752a, 0x79ea, 0x1268, 0x17e8, 0x7c7, 0x7e7, 0x867, 0x8a7, 0x13c8, 0x14e8, 0x1728, 0x3289, 0x3449, 0x3749, 0x3869, 0x74ca,
        0x74ea, 0x776a, 0x7a8a, 0x13e8, 0x3409, 0x11e8, 0x11a8, 0x1208, 0x1308, 0x14c8, 0x16c8, 0x1888, 0x33e9, 0x35e9, 0x37e9, 0x732a, 0x77ea, 0x768a, 0x792a, 0x7cea, 0x1508, 0x36c9, 0x1568, 0x1488,
        0x1548, 0x1648, 0x1848, 0x18a8, 0x3309, 0x3489, 0x3709, 0x718a, 0x748a, 0x788a, 0x78ca, 0x7baa, 0x7d0a, 0x15a8, 0x75ea, 0x3249, 0x17a8, 0x1788, 0x31c9, 0x32e9, 0x3349, 0x3469, 0x3629, 0x71aa,
        0x730a, 0x76ea, 0x7a6a, 0x7a2a, 0x7b6a, 0xfbab, 0x1688, 0x7bca, 0x3529, 0x3369, 0x3389, 0x3429, 0x3549, 0x35a9, 0x3669, 0x716a, 0x764a, 0x770a, 0x79ca, 0x7c2a, 0x7c0a, 0xfa4b, 0xfcab, 0x16e8,
        0xfc6b, 0x3769, 0x3509, 0x34c9, 0x3609, 0x3649, 0x36e9, 0x736a, 0x734a, 0x774a, 0x76aa, 0x7aca, 0xfaeb, 0x7c8a, 0xfb0b, 0xfd4b, 0x1748, 0xfd0b, 0x740a, 0x37a9, 0x3689, 0x714a, 0x3889, 0x724a,
        0x754a, 0x760a, 0x778a, 0x7aea, 0xfa8b, 0xfb8b, 0xfb6b, 0xfaab, 0xfe0b, 0x1828, 0xff6b, 0x790a, 0x746a, 0x72aa, 0x73aa, 0x758a, 0x75ca, 0x78aa, 0x7b0a, 0x7c4a, 0x7cca, 0xfc8b, 0xfceb, 0xfc0b,
        0xfd2b, 0xfeeb, 0x3209, 0xfe4b, 0x726a, 0x37c9, 0x3809, 0x728a, 0x72ea, 0x75aa, 0x786a, 0x782a, 0x7a4a, 0xfb4b, 0xfb2b, 0xfbeb, 0xfd6b, 0xfe8b, 0xff4b, 0x32a9, 0xff0b, 0x77aa, 0x738a, 0x756a,
        0x750a, 0x766a, 0x772a, 0x7a0a, 0x7c6a, 0x7caa, 0xfc4b, 0xfbcb, 0xfdab, 0xfe2b, 0xff2b, 0xff8b, 0x3269, 0x1ffac, 0x7b8a, 0x76ca, 0x78ea, 0x798a, 0x796a, 0x7b2a, 0x7b4a, 0xfa6b, 0xfc2b,
        0xfdcb, 0xfdeb, 0xfeab, 0xfecb, 0x1ff8c, 0x1ffec, 0x33a9, 0x3849, 0x16a8, 0x1428, 0x12c8, 0x12e8, 0x12a8, 0x1328, 0x1408, 0x1448, 0x1588, 0x1528, 0x1628, 0x1668, 0x1768, 0x1808, 0x31e9, 0x85,
    ],
];

#[cfg(test)]
mod tests {
    use super::*;
    fn noise(n: usize) -> Vec<i16> { let mut s = 1u32; (0..n).map(|_| { s = s.wrapping_mul(1664525).wrapping_add(1013904223); (s >> 16) as i16 / 4 }).collect() }
    fn units(e: &mut Enc, pcm: &[i16], piece: usize) -> Vec<Vec<u8>> { let mut u = vec![]; for p in pcm.chunks(piece) { e.push(p, &mut |d| u.push(d.to_vec())); } e.end(&mut |d| u.push(d.to_vec())); u }

    /// Each book is a whole tree of codes: sorted, every code begins where the one before ends
    #[test]
    fn books_are_whole() {
        for (c, t) in HUF.iter().enumerate() {
            assert_eq!(t.len(), if c == 0 { 121 } else if c < 3 || c == 5 || c == 6 { 81 } else if c < 5 { 81 } else { (LAV[c] as usize + 1).pow(2) });
            let mut v: Vec<(u64, u32)> = t.iter().map(|h| (((h >> 5) as u64) << (32 - (h & 31)), h & 31)).collect();
            v.sort();
            let mut at = 0;
            for (code, len) in v { assert_eq!(code, at, "book {c}"); at += 1 << (32 - len); }
            assert_eq!(at, 1 << 32, "book {c}");
        }
    }

    #[test]
    fn transform_is_the_sum() {
        let mut e = Enc::new(44100, 1, 64000).unwrap();
        for (i, s) in noise(2048).iter().enumerate() { e.pcm[0][i] = *s as f32; }
        e.mdct(0);
        for k in (0..1024).step_by(31) {
            let sum: f64 = (0..2048).map(|n| e.pcm[0][n] as f64 * (std::f64::consts::PI * (n as f64 + 0.5) / 2048.).sin() * (std::f64::consts::PI / 1024. * (n as f64 + 512.5) * (k as f64 + 0.5)).cos()).sum();
            assert!((2. * sum - e.x[0][k] as f64).abs() < 2., "{k}: {} {}", 2. * sum, e.x[0][k]);
        }
    }

    /// The decoder of the player gives the sound back 1024 samples late, however the samples came in, and no unit is too large
    #[test]
    fn decoder_gives_it_back() {
        for (rate, ch, bits) in [(44100, 1, 64000), (16000, 1, 24000), (48000, 2, 128000), (8000, 2, 500000)] {
            let n = rate as usize;
            let pcm: Vec<i16> = (0..n * ch).map(|i| { let t = (i / ch) as f32 / rate as f32; (9000. * (6.2832 * t * [440., 1000.][i % ch]).sin() + 3000. * (2000. * t * t * 6.2832).sin()) as i16 }).collect();
            let mut e = Enc::new(rate, ch as u32, bits).unwrap();
            let u = units(&mut e, &pcm, 4096);
            assert_eq!(u.len(), (n + 1023) / 1024 + 1);
            assert!(u.iter().all(|u| u.len() * 8 <= 6144 * ch));
            assert!(u == units(&mut Enc::new(rate, ch as u32, bits).unwrap(), &pcm, 1));
            let mut d = crate::fw::media::Aac::new(&e.config()).unwrap();
            let (mut o, mut all) = ([0i16; 4096], vec![]);
            for u in &u { let k = d.decode(u, &mut o); all.extend_from_slice(&o[..k]); }
            let (mut s, mut err) = (0f64, 0f64);
            for i in 2048 * ch..pcm.len() - 2048 * ch { let (a, b) = (pcm[i] as f64, all[i + 1024 * ch] as f64); s += a * a; err += (a - b) * (a - b); }
            assert!(s > 100. * err, "{rate} {ch}: {} dB", 10. * (s / err).log10());
        }
        // Silence, the loudest square, noise at a rate too low for it
        for (pcm, bits) in [(vec![0i16; 5000], 64000), ((0..5000).map(|i| if i / 50 % 2 == 0 { 32767 } else { -32768 }).collect(), 192000), (noise(5000), 1)] {
            let mut d = crate::fw::media::Aac::new(&Enc::new(44100, 1, bits).unwrap().config()).unwrap();
            let u = units(&mut Enc::new(44100, 1, bits).unwrap(), &pcm, 333);
            assert!(u.len() == 6 && u.iter().all(|u| u.len() <= 768 && d.decode(u, &mut [0; 2048]) == 1024));
        }
    }
}
