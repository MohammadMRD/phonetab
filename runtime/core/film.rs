//! What tinydroid.Recorder needs to make a file out of sound and pictures: the encoder for AAC (aacenc.rs), and the way to that of the host for H.264.
use super::codec::ours;
use crate::aacenc::Enc;
use crate::natives::io::buf_ptr;
use crate::sound::{Decoder, Info, Near, Src};
use crate::vm::*;

/// A file of AAC frames with a header before each (.aac), as MediaRecorder writes it, too: where every frame is, and the decoder that they need
pub struct Adts { d: super::media::Aac, conf: [u8; 2], at: Vec<u64>, n: usize, near: Near, i: Info }
/// The whole length of the frame that has this header, and what comes before its sound
fn head(h: &[u8]) -> Option<(usize, usize)> {
    if h.len() < 7 || h[0] != 0xff || h[1] & 0xf6 != 0xf0 { return None; }
    let (n, k) = ((h[3] as usize & 3) << 11 | (h[4] as usize) << 3 | h[5] as usize >> 5, if h[1] & 1 == 0 { 9 } else { 7 });
    (n > k).then_some((n, k))
}
impl Adts {
    pub fn open(s: &mut dyn Src, len: u64) -> Option<Adts> {
        let mut near = Near::default();
        let h = near.get(s, 0, 7).to_vec();
        head(&h)?;
        let (o, i, c) = ((h[2] >> 6) + 1, h[2] >> 2 & 15, (h[2] & 1) << 2 | h[3] >> 6);
        let conf = [o << 3 | i >> 1, i << 7 | c << 3];
        let d = super::media::Aac::new(&conf)?;
        let (mut at, mut p) = (vec![], 0);
        // (a file that was cut off ends with its last whole frame)
        while let Some((n, _)) = head(near.get(s, p, 7)).filter(|h| p + h.0 as u64 <= len) { at.push(p); p += n as u64; }
        // two that follow each other: one alone may be anything
        if at.len() < 2 { return None; }
        let i = Info { rate: d.rate, ch: d.ch, frames: at.len() as u64 * 1024, bits: 16, mime: "audio/mp4a-latm" };
        at.push(p);
        Some(Adts { d, conf, at, n: 0, near, i })
    }
    fn frame(&mut self, s: &mut dyn Src) -> Option<Vec<u8>> {
        let (a, b) = (*self.at.get(self.n)?, *self.at.get(self.n + 1)?);
        self.n += 1;
        let f = self.near.get(s, a, (b - a) as usize);
        let (n, k) = head(f)?;
        f.get(k..n).map(|f| f.to_vec())
    }
}
impl Decoder for Adts {
    fn info(&self) -> Info { self.i }
    fn place(&self) -> u64 { self.at[self.n.min(self.at.len() - 1)] }
    fn next(&mut self, s: &mut dyn Src, out: &mut Vec<i16>) -> bool {
        let Some(f) = self.frame(s) else { return false };
        let n = out.len();
        out.resize(n + 2048, 0);
        let k = self.d.decode(&f, &mut out[n..]);
        out.truncate(n + k);
        // a frame that is broken is silent, and the rest goes on in time
        if k == 0 { out.resize(n + 1024 * self.i.ch as usize, 0); }
        true
    }
    fn seek(&mut self, _: &mut dyn Src, frame: u64) -> u64 { self.n = (frame / 1024).min(self.at.len() as u64 - 1) as usize; self.d.reset(); self.n as u64 * 1024 }
    fn setup(&self, _: &mut dyn Src) -> Option<Vec<Vec<u8>>> { Some(vec![self.conf.to_vec()]) }
    fn packet(&mut self, s: &mut dyn Src, out: &mut Vec<u8>) -> Option<u64> { let t = self.n as u64 * 1024; let f = self.frame(s)?; out.clear(); out.extend_from_slice(&f); Some(t) }
}

fn enc(h: i64) -> &'static mut Enc { unsafe { &mut *(h as usize as *mut Enc) } }

pub fn register(n: &mut Nats) {
    fn rec(vm: &mut Vm, a: A) -> NRes { ours(vm, a, "Ltinydroid/Recorder;") }
    n.class("Landroid/media/MediaRecorder;");
    for s in ["native_init", "native_setup", "native_reset", "native_finalize", "release", "setParameter", "setAudioSource", "setVideoSource", "setOutputFormat", "setAudioEncoder", "setVideoEncoder", "setVideoSize", "setVideoFrameRate", "setMaxDuration", "setMaxFileSize",
        "setCamera", "_setOutputFile", "_setNextOutputFile", "_prepare", "getSurface", "start", "stop", "pause", "resume", "getMaxAmplitude"] { n.n(s, rec); }
    for s in ["setPrivacySensitive", "isPrivacySensitive"] { n.n(s, |_, _| Ok(0)); }
    n.class("Landroid/media/CamcorderProfile;");
    n.n("native_init", |_, _| Ok(0));
    for s in ["native_has_camcorder_profile", "native_get_camcorder_profile"] { n.n(s, rec); }

    n.class("Ltinydroid/Recorder;");
    n.n("aac", |_, a| Ok(Enc::new(a.u(0), a.u(1), a.u(2)).map_or(0, crate::handle)));
    n.n("sound", |vm, a| {
        // each unit behind its length in two bytes; no numbers any more: what is left
        let mut o = vec![];
        let mut out = |b: &[u8]| { o.extend_from_slice(&(b.len() as u16).to_be_bytes()); o.extend_from_slice(b); };
        let (e, n) = (enc(a.j(0)), a.u(3) as i32);
        if n < 0 { e.end(&mut out); } else {
            let n = (n as usize).min(vm.heap.len(a.r(2)) as usize);
            e.push(unsafe { std::slice::from_raw_parts(vm.heap.ptr(a.r(2)).add(8) as *const i16, n) }, &mut out);
        }
        Ok(vm.arr_bytes(&o) as u64)
    });
    n.n("config", |vm, a| Ok(vm.arr_bytes(&enc(a.j(0)).config()) as u64));
    n.n("adts", |vm, a| Ok(vm.arr_bytes(&enc(a.j(0)).adts(a.u(2) as usize)) as u64));
    n.n("close", |_, a| { unsafe { drop(Box::from_raw(enc(a.j(0)))) } Ok(0) });
    n.n("film", |vm, a| Ok(vm.host.film(a.u(0), a.u(1), a.u(2), a.u(3)) as u64));
    n.n("picture", |vm, a| {
        let (stride, w, h) = (a.u(1) as usize, a.u(2) as usize, a.u(3) as usize);
        let (p, len) = (buf_ptr(vm, a.r(0)), vm.get_field(a.r(0), "capacity") as u32 as usize);
        if p.is_null() || w == 0 || h == 0 || len < stride * (h - 1) + w * 4 { return Ok(0); }
        Ok(vm.host.picture(unsafe { std::slice::from_raw_parts(p, stride * (h - 1) + w * 4) }, stride, w, h, a.j(4)) as u64)
    });
    n.n("coded", |vm, a| {
        let mut b = vec![];
        let (how, us, key) = vm.host.coded(&mut b);
        for (i, v) in [how as i64, us, key as i64].into_iter().enumerate() { unsafe { (vm.heap.ptr(a.r(0)).add(8) as *mut i64).add(i).write_unaligned(v); } }
        Ok(if how > 0 { vm.arr_bytes(&b) as u64 } else { 0 })
    });
    n.n("able", |vm, _| Ok(vm.host.film(0, 0, 0, 0) as u64));
    n.n("planes", |vm, a| {
        let (w, h) = (a.u(2) as usize, a.u(3) as usize);
        let (p, len) = (buf_ptr(vm, a.r(0)), vm.get_field(a.r(0), "capacity") as u32 as usize);
        if p.is_null() || len < w * h * 3 / 2 { return Ok(0); }
        Ok(vm.host.picture(unsafe { std::slice::from_raw_parts(p, w * h * 3 / 2) }, a.u(1) as usize, w, h, a.j(4)) as u64)
    });
    n.n("whole", |vm, _| { vm.host.whole(); Ok(0) });
    n.n("size", |vm, a| { let h = vm.get_field(a.r(0), "mNativeObject") as usize; if h != 0 { let mut s = unsafe { &*(h as *const super::view::SurfRc) }.borrow_mut(); (s.w, s.h) = (a.u(1) as i32, a.u(2) as i32); } Ok(0) });
    n.n("cut", |vm, a| { vm.host.cut(a.u(0) != 0); Ok(0) });
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Half a second of a tone as a file: it is known, as long as it was, and goes on where somebody has gone to
    #[test]
    fn reads_what_it_has_written() {
        let pcm: Vec<i16> = (0..8000).map(|i| ((i as f64 * 0.3).sin() * 9000.) as i16).collect();
        let mut e = Enc::new(16000, 1, 48000).unwrap();
        let (mut units, mut file) = (vec![], vec![]);
        e.push(&pcm, &mut |b| units.push(b.to_vec()));
        e.end(&mut |b| units.push(b.to_vec()));
        for u in &units { file.extend(e.adts(u.len())); file.extend(u); }
        // the last one is cut off
        let len = file.len() - 3;
        let mut s = &file[..len];
        let mut d = crate::sound::open(&mut s, len as u64).unwrap();
        assert_eq!(d.info(), Info { rate: 16000, ch: 1, frames: (units.len() as u64 - 1) * 1024, bits: 16, mime: "audio/mp4a-latm" });
        let mut out = vec![];
        while d.next(&mut s, &mut out) {}
        assert_eq!(out.len(), (units.len() - 1) * 1024);
        let off: i64 = (1024..5000).map(|i| (out[i + 1024] as i64 - pcm[i] as i64).pow(2)).sum::<i64>() / 3976;
        assert!(off < 9000 * 9000 / 200, "{off}");
        assert_eq!(d.seek(&mut s, 3000), 2048);
        let mut p = vec![];
        assert_eq!(d.packet(&mut s, &mut p), Some(2048));
        assert_eq!(p, units[2]);
        // a single header, or half of one, is no such file
        assert!(Adts::open(&mut &file[..units[0].len() + 7], units[0].len() as u64 + 7).is_none());
        assert!(Adts::open(&mut &file[..5], 5).is_none());
    }
}
