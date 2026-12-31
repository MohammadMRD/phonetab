//! The microphone. The host says what it hears at 48 kHz, one number for each moment; every AudioRecord that is running gets that at its own speed and keeps it until the app
//! fetches it. The host listens only while one of them runs. Whether the app may, its owner has said to the device (tinydroid.Ask), and to the host as well.
use super::audio::RATE;
use crate::vm::*;
use std::cell::RefCell;
use std::collections::VecDeque;
use std::rc::Rc;

pub struct Rec { rate: u32, ch: u32, fmt: u32, cap: usize, session: u32, src: u32, port: u32, on: bool, /* something was heard since it runs */ live: bool, q: VecDeque<i16>, /* what was heard last, and where in it the next number for the app lies */ past: Vec<f32>, at: f64, /* since when it runs (ns), and how many moments the app has fetched or lost */ since: u64, pos: u64 }
#[derive(Default)]
pub struct Mic { recs: Vec<Rc<RefCell<Rec>>>, ports: u32, /* the host does not let us hear: then it is silent, as on a phone that has muted the app */ pub deaf: bool, on: bool }

fn size(fmt: u32) -> usize { match fmt { 3 => 1, 4 => 4, _ => 2 } }
impl Rec {
    fn frame(&self) -> usize { self.ch as usize * size(self.fmt) }
    fn put(&mut self, v: i16) { if self.q.len() >= self.cap { self.q.pop_front(); self.pos += 1; } self.q.push_back(v); }
    /// Another speed: each number is a mean of those around it, weighed so that no tone gets through that is too high for the new speed and would come out as another one
    fn hear(&mut self, d: &[i16]) {
        self.live = true;
        if self.rate == RATE { for v in d { self.put(*v); } return; }
        let step = RATE as f64 / self.rate as f64;
        let cut = 0.92 * (1. / step).min(1.);
        let half = 12. / cut;
        self.past.extend(d.iter().map(|v| *v as f32));
        while self.at + half < self.past.len() as f64 {
            let (a, b) = ((self.at - half).ceil().max(0.) as usize, (self.at + half).floor() as usize);
            let (mut s, mut all) = (0f64, 0f64);
            for i in a..=b {
                let u = i as f64 - self.at;
                let x = std::f64::consts::PI * u * cut;
                let w = if x.abs() < 1e-9 { 1. } else { x.sin() / x } * (0.5 + 0.5 * (std::f64::consts::PI * u / half).cos());
                s += w * self.past[i] as f64;
                all += w;
            }
            self.put((s / all).round().clamp(-32768., 32767.) as i16);
            self.at += step;
        }
        let gone = (self.at - half).floor().max(0.) as usize;
        self.past.drain(..gone);
        self.at -= gone as f64;
    }
}
/// The host has heard this.
pub fn heard(vm: &mut Vm, d: &[i16]) { for r in &vm.ext.fw.mic.recs { let mut r = r.borrow_mut(); if r.on { r.hear(d); } } }
/// Listen as long as somebody records.
fn tell(vm: &mut Vm) {
    let on = vm.ext.fw.mic.recs.iter().any(|r| r.borrow().on);
    if on != vm.ext.fw.mic.on { vm.ext.fw.mic.on = on; vm.host.listen(on); }
}
fn of(vm: &Vm, a: A) -> Option<Rc<RefCell<Rec>>> { let h = vm.get_field(a.r(0), "mNativeRecorderInJavaObj"); if h == 0 { None } else { Some(unsafe { &*(h as usize as *const Rc<RefCell<Rec>>) }.clone()) } }
/// May this app hear anything?
fn may(vm: &mut Vm, pkg: &str) -> bool {
    if !vm.host.mic() || pkg.contains('/') { return false; }
    vm.ext.files.slurp(&format!("/data/system/grants/{pkg}")).is_some_and(|b| String::from_utf8_lossy(&b).lines().any(|l| l == "android.permission.RECORD_AUDIO"))
}
/// Fill `n` bytes at `p` with what was heard. Returns bytes, or waits until there is more.
fn read(vm: &mut Vm, a: A, p: &dyn Fn(&Vm) -> *mut u8, n: usize, block: bool) -> Result<usize, Trap> {
    vm.hurry(-16);
    let Some(r) = of(vm, a) else {
        let th = vm.t();
        if th.nstate != 0 { th.wake_at = u64::MAX; return Ok(th.saved as usize); }
        return Ok(-3i32 as u32 as usize);
    };
    let now = vm.host.now();
    let deaf = vm.ext.fw.mic.deaf;
    let to = p(vm);
    let mut r = r.borrow_mut();
    // As long as the host asks its owner, there is silence, too: apps take a microphone that says nothing at all for a broken one
    if r.on && (deaf || !r.live && now > r.since + 700_000_000) { let due = (now - r.since) as u128 * r.rate as u128 / 1_000_000_000; for _ in 0..(due as u64).saturating_sub(r.pos + r.q.len() as u64).min(r.cap as u64) { r.put(0); } }
    let th = vm.t();
    if th.nstate == 0 { th.nstate = 1; th.saved = 0; }
    let (fb, ch, fmt) = (r.frame(), r.ch as usize, r.fmt);
    let done = th.saved as usize;
    let k = r.q.len().min((n - done) / fb);
    for i in 0..k {
        let v = r.q.pop_front().unwrap();
        for c in 0..ch { unsafe { let o = to.add(done + i * fb + c * size(fmt)); match fmt { 3 => *o = ((v >> 8) + 128) as u8, 4 => (o as *mut f32).write_unaligned(v as f32 / 32768.), _ => (o as *mut i16).write_unaligned(v) } } }
    }
    r.pos += k as u64;
    th.saved += (k * fb) as u32;
    let left = (n - done) / fb - k;
    if left == 0 || !block || !r.on { th.wake_at = u64::MAX; return Ok(done + k * fb); }
    // look again when the rest should be there, but soon: it may have been stopped meanwhile
    th.wake_at = now + (left as u64 * 1_000_000_000 / r.rate as u64).clamp(5_000_000, 40_000_000);
    Err(Trap::Block(Wait::Sleep))
}
pub fn register(n: &mut Nats) {
    n.class("Landroid/media/AudioRecord;");
    n.n("native_get_min_buff_size", |_, a| { let b = match a.i(2) { 3 => 1, 2 => 2, 4 => 4, _ => return Ok(-2i32 as u32 as u64) }; if !(4000..=192_000).contains(&a.i(0)) { return Ok(-2i32 as u32 as u64); } Ok(((a.i(0) / 25).max(256) * a.i(1).max(1) * b) as u64) });
    n.n("native_setup", |vm, a| {
        // this, weak this, attributes, int[] rate, channel mask, index mask, format, bytes, int[] session, package, J
        let pkg = if a.r(9) == 0 { String::new() } else { vm.str_get(a.r(9)) };
        // as when somebody else has the microphone, or it is not allowed
        if !may(vm, &pkg) { return Ok(-20i32 as u32 as u64); }
        let rate = match vm.heap.r32(a.r(3), 8) { 0 => RATE, r => r };
        let ch = if a.u(5) != 0 { a.u(5).count_ones() } else { a.u(4).count_ones() };
        let fmt = match a.u(6) { 0 | 1 => 2, f => f };
        if !(4000..=192_000).contains(&rate) || !(1..=8).contains(&ch) || !matches!(fmt, 2..=4) { return Ok(-17i32 as u32 as u64); }
        vm.heap.w32(a.r(3), 8, rate);
        let m = &mut vm.ext.fw.mic;
        m.ports += 1;
        let port = m.ports;
        let session = match vm.heap.r32(a.r(8), 8) { 0 => { let s = 100_000 + port * 8; vm.heap.w32(a.r(8), 8, s); s } s => s };
        let src = if a.r(2) == 0 { 0 } else { vm.get_field(a.r(2), "mSource") as u32 };
        let mut r = Rec { rate, ch, fmt, cap: 0, session, src, port, on: false, live: false, q: VecDeque::new(), past: vec![], at: 0., since: 0, pos: 0 };
        r.cap = (a.u(7) as usize / r.frame()).max(rate as usize / 10);
        let r = Rc::new(RefCell::new(r));
        vm.ext.fw.mic.recs.push(r.clone());
        vm.set_field(a.r(0), "mNativeRecorderInJavaObj", crate::handle(r));
        Ok(0)
    });
    fn free(vm: &mut Vm, a: A) -> NRes {
        let h = vm.get_field(a.r(0), "mNativeRecorderInJavaObj");
        if h == 0 { return Ok(0); }
        vm.set_field(a.r(0), "mNativeRecorderInJavaObj", 0);
        let r = *unsafe { Box::from_raw(h as usize as *mut Rc<RefCell<Rec>>) };
        r.borrow_mut().on = false;
        vm.ext.fw.mic.recs.retain(|x| !Rc::ptr_eq(x, &r));
        tell(vm);
        Ok(0)
    }
    n.n("native_release", free);
    n.n("native_finalize", free);
    n.n("native_start", |vm, a| {
        let Some(r) = of(vm, a) else { return Ok(-3i32 as u32 as u64) };
        let now = vm.host.now();
        { let mut r = r.borrow_mut(); if !r.on { (r.on, r.live, r.since, r.pos, r.at) = (true, false, now, 0, 0.); r.q.clear(); r.past.clear(); } }
        tell(vm);
        Ok(0)
    });
    n.n("native_stop", |vm, a| { if let Some(r) = of(vm, a) { r.borrow_mut().on = false; tell(vm); } Ok(0) });
    n.n("native_read_in_byte_array", |vm, a| { let (r, o) = (a.r(1), a.u(2) as usize); read(vm, a, &move |vm| unsafe { vm.heap.ptr(r).add(8 + o) }, a.u(3) as usize, a.z(4)).map(|n| n as u64) });
    n.n("native_read_in_short_array", |vm, a| { let (r, o) = (a.r(1), a.u(2) as usize); read(vm, a, &move |vm| unsafe { vm.heap.ptr(r).add(8 + o * 2) }, a.u(3) as usize * 2, a.z(4)).map(|n| if n as i32 > 0 { n as u64 / 2 } else { n as u64 }) });
    n.n("native_read_in_float_array", |vm, a| { let (r, o) = (a.r(1), a.u(2) as usize); read(vm, a, &move |vm| unsafe { vm.heap.ptr(r).add(8 + o * 4) }, a.u(3) as usize * 4, a.z(4)).map(|n| if n as i32 > 0 { n as u64 / 4 } else { n as u64 }) });
    n.n("native_read_in_direct_buffer", |vm, a| { let p = vm.get_field(a.r(1), "address"); if p == 0 { return Ok(-2i32 as u32 as u64); } read(vm, a, &move |_| p as usize as *mut u8, a.u(2) as usize, a.z(3)).map(|n| n as u64) });
    n.n("native_get_buffer_size_in_frames", |vm, a| Ok(of(vm, a).map_or(-3i32 as u32 as u64, |r| r.borrow().cap as u64)));
    n.n("native_getPortId", |vm, a| Ok(of(vm, a).map_or(0, |r| r.borrow().port as u64)));
    n.n("native_get_timestamp", |vm, a| {
        let Some(r) = of(vm, a) else { return Ok(-3i32 as u32 as u64) };
        let (on, pos) = { let r = r.borrow(); (r.on, r.pos + r.q.len() as u64) };
        if !on { return Ok(-3i32 as u32 as u64); }
        let now = vm.host.now();
        vm.set_field(a.r(1), "framePosition", pos);
        vm.set_field(a.r(1), "nanoTime", now);
        Ok(0)
    });
    n.n("native_setInputDevice", |_, _| Ok(1));
    for s in ["native_set_marker_pos", "native_get_marker_pos", "native_set_pos_update_period", "native_get_pos_update_period", "native_enableDeviceCallback", "native_disableDeviceCallback", "native_getRoutedDeviceId", "native_get_active_microphones", "native_set_preferred_microphone_direction", "native_set_preferred_microphone_field_dimension"] { n.n(s, |_, _| Ok(0)); }
    // who records right now: number, session, source, speed, channels, and whether he hears nothing, for each
    n.class("Ltinydroid/Sys;");
    n.n("recorders", |vm, _| { let deaf = vm.ext.fw.mic.deaf as i32; let v: Vec<i32> = vm.ext.fw.mic.recs.iter().map(|r| r.borrow()).filter(|r| r.on).flat_map(|r| [r.port as i32, r.session as i32, r.src as i32, r.rate as i32, r.ch as i32, deaf]).collect(); Ok(vm.arr_ints(&v) as u64) });
}
#[cfg(test)]
mod tests {
    use super::*;
    /// How loud a tone is after it was brought to 16 kHz
    fn tone(hz: f64) -> f64 {
        let mut r = Rec { rate: 16000, ch: 1, fmt: 2, cap: 1 << 20, session: 0, src: 0, port: 0, on: true, live: false, q: VecDeque::new(), past: vec![], at: 0., since: 0, pos: 0 };
        let d: Vec<i16> = (0..48000).map(|i| ((i as f64 * hz * std::f64::consts::TAU / 48000.).sin() * 10000.) as i16).collect();
        for c in d.chunks(777) { r.hear(c); }
        assert!((15900..=16000).contains(&r.q.len()), "{}", r.q.len());
        let q: Vec<f64> = r.q.iter().skip(200).take(15000).map(|v| *v as f64).collect();
        (q.iter().map(|v| v * v).sum::<f64>() / q.len() as f64).sqrt() / (10000. / 2f64.sqrt())
    }
    #[test]
    fn speech_stays_and_what_is_too_high_goes() {
        for hz in [100., 1000., 5000.] { assert!((tone(hz) - 1.).abs() < 0.03, "{hz}: {}", tone(hz)); }
        for hz in [9500., 12000., 20000.] { assert!(tone(hz) < 0.02, "{hz}: {}", tone(hz)); }
    }
}
