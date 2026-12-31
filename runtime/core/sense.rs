//! Sensors of motion. The host says how the device is held and how it moves, and does so only while an app listens. Every sensor of motion that a phone has is worked out of that:
//! those that listen in Java get it on the thread of their looper, native code from a queue that its looper watches.
use super::os::{wake_looper, Cb, Watch};
use crate::a64::hle::Table;
use crate::a64::proc::Ctx;
use crate::vfs::{FKind, OpenFile};
use crate::vm::*;
use std::collections::VecDeque;

const G: f32 = 9.80665;
/// Type (and number) of a sensor, its name, the name of its type, the most it can say, the smallest step, how many numbers it has
struct Kind { ty: i32, name: &'static str, id: &'static str, most: f32, step: f32, n: usize }
const KINDS: [Kind; 8] = [
    Kind { ty: 1, name: "Accelerometer", id: "android.sensor.accelerometer", most: 78.4532, step: 0.0024, n: 3 },
    Kind { ty: 2, name: "Magnetometer", id: "android.sensor.magnetic_field", most: 1300., step: 0.15, n: 3 },
    Kind { ty: 3, name: "Orientation", id: "android.sensor.orientation", most: 360., step: 0.01, n: 3 },
    Kind { ty: 4, name: "Gyroscope", id: "android.sensor.gyroscope", most: 34.906586, step: 0.001, n: 3 },
    Kind { ty: 9, name: "Gravity", id: "android.sensor.gravity", most: G, step: 0.0024, n: 3 },
    Kind { ty: 10, name: "Linear acceleration", id: "android.sensor.linear_acceleration", most: 78.4532, step: 0.0024, n: 3 },
    Kind { ty: 11, name: "Rotation vector", id: "android.sensor.rotation_vector", most: 1., step: 0.0001, n: 5 },
    Kind { ty: 15, name: "Game rotation vector", id: "android.sensor.game_rotation_vector", most: 1., step: 0.0001, n: 4 },
];
/// µs between two values at best
const FAST: i32 = 10_000;
type Values = [f32; 5];

/// What the host has said last: acceleration as a phone measures it (with what holds it against gravity), turning in rad/s, and how it is held: the quaternion x, y, z, w from the device to east, north and up
#[derive(Clone, Copy)]
pub struct Motion { pub acc: [f32; 3], pub gyro: [f32; 3], pub q: [f32; 4] }
/// Rows: east, north, up, as the device sees them
fn turned([x, y, z, w]: [f32; 4]) -> [[f32; 3]; 3] {
    [[1. - 2. * (y * y + z * z), 2. * (x * y - z * w), 2. * (x * z + y * w)], [2. * (x * y + z * w), 1. - 2. * (x * x + z * z), 2. * (y * z - x * w)], [2. * (x * z - y * w), 2. * (y * z + x * w), 1. - 2. * (x * x + y * y)]]
}
fn values(m: &Motion, ty: i32) -> Values {
    let r = turned(m.q);
    let three = |v: [f32; 3]| [v[0], v[1], v[2], 0., 0.];
    match ty {
        1 => three(m.acc),
        // the field of the earth in the middle latitudes, µT
        2 => three(std::array::from_fn(|i| 22. * r[1][i] - 42. * r[2][i])),
        3 => { let a = (-r[1][0]).atan2(r[0][0]).to_degrees(); [if a < 0. { a + 360. } else { a }, (-r[2][1]).atan2(r[2][2]).to_degrees(), r[2][0].clamp(-1., 1.).asin().to_degrees(), 0., 0.] }
        4 => three(m.gyro),
        9 => three(r[2].map(|v| v * G)),
        10 => three(std::array::from_fn(|i| m.acc[i] - r[2][i] * G)),
        // the half with a positive last number, as Android has it; and how sure it is, in radians
        _ => { let s = if m.q[3] < 0. { -1. } else { 1. }; [m.q[0] * s, m.q[1] * s, m.q[2] * s, m.q[3] * s, 0.05] }
    }
}

struct On { ty: i32, every: u64, next: u64 }
enum Ear { Java { weak: u32, looper: u32 }, Native { fd: i32, wait: VecDeque<(i32, Values, u64)> } }
struct Queue { id: u64, ear: Ear, on: Vec<On> }
#[derive(Default)]
pub struct Sense { all: Vec<Queue>, last: u64, on: bool }

fn find(vm: &mut Vm, id: u64) -> Option<&mut Queue> { vm.ext.fw.sense.all.iter_mut().find(|q| q.id == id) }
/// The host tells how the device moves as long as somebody listens.
fn tell(vm: &mut Vm) {
    let on = vm.ext.fw.sense.all.iter().any(|q| !q.on.is_empty());
    if on != vm.ext.fw.sense.on { vm.ext.fw.sense.on = on; vm.host.sense(on); }
}
fn open(vm: &mut Vm, ear: Ear) -> u64 { let s = &mut vm.ext.fw.sense; s.last += 1; s.all.push(Queue { id: s.last, ear, on: vec![] }); s.last }
fn close(vm: &mut Vm, id: u64) {
    let Some(i) = vm.ext.fw.sense.all.iter().position(|q| q.id == id) else { return };
    match vm.ext.fw.sense.all.swap_remove(i).ear {
        Ear::Java { weak, .. } => vm.drop_global(weak),
        Ear::Native { fd, .. } => { for l in vm.ext.fw.loopers.iter_mut() { l.fds.retain(|f| f.fd != fd); } let _ = vm.ext.files.close(fd); }
    }
    tell(vm);
}
fn listen(vm: &mut Vm, id: u64, ty: i32, every: Option<i32>) -> i32 {
    if !KINDS.iter().any(|k| k.ty == ty) { return -22; }
    let Some(q) = find(vm, id) else { return -22 };
    let was = q.on.iter().position(|o| o.ty == ty).map(|i| q.on.swap_remove(i).next);
    if let Some(us) = every { q.on.push(On { ty, every: us.max(FAST) as u64 * 1000, next: was.unwrap_or(0) }); }
    tell(vm);
    0
}
/// The host has news.
pub fn sensed(vm: &mut Vm, m: &Motion) {
    let now = vm.host.now();
    let (mut wake, mut full) = (vec![], vec![]);
    for q in vm.ext.fw.sense.all.iter_mut() {
        for o in q.on.iter_mut() {
            // (the host is not exact: a little too early is on time)
            if now + 3_000_000 < o.next { continue; }
            o.next = o.next.max(now.saturating_sub(o.every)) + o.every;
            let v = values(m, o.ty);
            match &mut q.ear {
                Ear::Java { looper, .. } => {
                    let l = &mut vm.ext.fw.loopers[*looper as usize].cbs;
                    // whoever is late gets the newest
                    match l.iter_mut().find_map(|c| match c { Cb::Sense(i, t, old, at) if *i == q.id && *t == o.ty => Some((old, at)), _ => None }) { Some((old, at)) => (*old, *at) = (v, now), None => l.push_back(Cb::Sense(q.id, o.ty, v, now)) }
                    if !wake.contains(looper) { wake.push(*looper); }
                }
                Ear::Native { fd, wait } => { if wait.len() == 100 { wait.pop_front(); } wait.push_back((o.ty, v, now)); if !full.contains(fd) { full.push(*fd); } }
            }
        }
    }
    for l in wake { wake_looper(vm, l); }
    if !full.is_empty() { for fd in full { flag(vm, fd, true); } crate::natives::io::wake_io(vm); }
}
fn flag(vm: &mut Vm, fd: i32, on: bool) { if let Ok(f) = vm.ext.files.get(fd) { if let FKind::Event(v) = &mut f.borrow_mut().kind { *v = on as u64; } } }
/// On the thread that listens
pub fn deliver(vm: &mut Vm, id: u64, ty: i32, v: Values, at: u64) -> NRes {
    let Some(q) = find(vm, id) else { return Ok(0) };
    let Ear::Java { weak, .. } = q.ear else { return Ok(0) };
    if !q.on.iter().any(|o| o.ty == ty) { return Ok(0); }
    let n = KINDS.iter().find(|k| k.ty == ty).map_or(3, |k| k.n);
    let arr = vm.heap.new_arr(vm.k.f_arr, 16);
    unsafe { std::ptr::copy_nonoverlapping(v.as_ptr(), vm.heap.ptr(arr).add(8) as *mut f32, n); }
    let w = vm.globals[weak as usize];
    let o = if w == 0 { 0 } else { vm.heap.r32(w, vm.heap.referent_off) };
    if o == 0 { return Ok(0); }
    let c = vm.boot("Landroid/hardware/SystemSensorManager$BaseEventQueue;");
    let m = vm.method(c, "dispatchSensorEvent", "(I[FIJ)V");
    let m = vm.select(vm.heap.class_of(o), m);
    Err(Trap::call(m, &[o, ty as u32, arr, 3, at as u32, (at >> 32) as u32]))
}

pub fn register(n: &mut Nats) {
    n.class("Landroid/hardware/SystemSensorManager;");
    for s in ["nativeClassInit", "nativeGetDynamicSensors", "nativeIsDataInjectionEnabled", "nativeDestroyDirectChannel", "nativeCreateDirectChannel", "nativeConfigDirectChannel"] { n.n(s, |_, _| Ok(0)); }
    n.n("nativeSetOperationParameter", |_, _| Ok(-1i32 as u32 as u64));
    n.n("nativeCreate", |_, _| Ok(1));
    n.n("nativeGetSensorAtIndex", |vm, a| {
        let Some(k) = KINDS.get(a.i(3) as usize).filter(|_| vm.host.moves()) else { return Ok(0) };
        let g = vm.global(a.r(2));
        for (f, s) in [("mName", k.name), ("mVendor", "PhoneTab"), ("mStringType", k.id), ("mRequiredPermission", "")] { let r = vm.str_new(s); let o = vm.globals[g as usize]; vm.set_field(o, f, r as u64); }
        let o = vm.globals[g as usize];
        for (f, v) in [("mVersion", 1), ("mHandle", k.ty), ("mType", k.ty), ("mMinDelay", FAST), ("mMaxDelay", 200_000), ("mFlags", 0)] { vm.set_field(o, f, v as u32 as u64); }
        for (f, v) in [("mMaxRange", k.most), ("mResolution", k.step), ("mPower", 0.1)] { vm.set_field(o, f, v.to_bits() as u64); }
        vm.drop_global(g);
        Ok(1)
    });
    n.class("Ltinydroid/Sys;");
    n.n("uuids", |vm, _| {
        let mut l: Vec<String> = vec![];
        // the framework has loader 0
        for d in vm.dexes.iter().filter(|d| d.loader != 0) {
            for i in 0..crate::dex::rd32(d.data, 0x38) {
                let (s, n) = d.string(i);
                if n == 36 && s.len() == 36 && s.iter().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { *c == b'-' } else { c.is_ascii_hexdigit() }) { l.push(String::from_utf8_lossy(s).to_lowercase()); }
            }
        }
        l.sort();
        l.dedup();
        l.truncate(400);
        Ok(vm.arr_strs(&l) as u64)
    });
    n.class("Landroid/hardware/SystemSensorManager$BaseEventQueue;");
    // manager, weak queue, message queue, package, mode, other package. It belongs to the looper of the message queue, which need not be that of this thread
    n.n("nativeInitBaseEventQueue", |vm, a| { let looper = vm.get_field(a.r(3), "mPtr") as u32; let weak = vm.global(a.r(2)); Ok(open(vm, Ear::Java { weak, looper })) });
    n.n("nativeEnableSensor", |vm, a| Ok(listen(vm, a.j(0) as u64, a.i(2), Some(a.i(3))) as u32 as u64));
    n.n("nativeDisableSensor", |vm, a| Ok(listen(vm, a.j(0) as u64, a.i(2), None) as u32 as u64));
    n.n("nativeDestroySensorEventQueue", |vm, a| { close(vm, a.j(0) as u64); Ok(0) });
    for s in ["nativeFlushSensor", "nativeInjectSensorData"] { n.n(s, |_, _| Ok(0)); }
}

/// The same for native code (libandroid)
pub fn functions(r: &mut dyn Table) {
    macro_rules! x { ($c:ident, $i:expr) => { $c.cpu.x[$i] } }
    // a sensor is the address of its description; the list of all of them stays for good
    fn all() -> &'static [u64; KINDS.len()] { static mut ALL: [u64; KINDS.len()] = [0; KINDS.len()]; #[allow(static_mut_refs)] unsafe { for (a, k) in ALL.iter_mut().zip(&KINDS) { *a = k as *const Kind as usize as u64; } &ALL } }
    fn kind(h: u64) -> Option<&'static Kind> { KINDS.iter().find(|k| *k as *const Kind as usize as u64 == h) }
    fn text(s: &'static str) -> u64 { static mut SAID: Vec<(&str, u64)> = vec![]; #[allow(static_mut_refs)] unsafe { if let Some(t) = SAID.iter().find(|t| t.0 == s) { return t.1; } let p = std::ffi::CString::new(s).unwrap().into_raw() as usize as u64; SAID.push((s, p)); p } }
    fn float(c: &mut Ctx, v: f32) -> NRes { c.cpu.v[0] = [v.to_bits() as u64, 0]; Ok(c.cpu.x[0]) }
    for n in ["ASensorManager_getInstance", "ASensorManager_getInstanceForPackage"] { r.f(n, |_, _| Ok(4096)); }
    r.f("ASensorManager_getSensorList", |vm, c| { if x!(c, 1) != 0 { unsafe { *(x!(c, 1) as usize as *mut u64) = all().as_ptr() as usize as u64; } } Ok(if vm.host.moves() { KINDS.len() as u64 } else { 0 }) });
    for n in ["ASensorManager_getDefaultSensor", "ASensorManager_getDefaultSensorEx"] { r.f(n, |vm, c| Ok(all()[..].iter().copied().find(|h| vm.host.moves() && kind(*h).is_some_and(|k| k.ty == x!(c, 1) as i32)).unwrap_or(0))); }
    r.f("ASensor_getName", |_, c| Ok(kind(x!(c, 0)).map_or(0, |k| text(k.name))));
    r.f("ASensor_getVendor", |_, _| Ok(text("PhoneTab")));
    r.f("ASensor_getStringType", |_, c| Ok(kind(x!(c, 0)).map_or(0, |k| text(k.id))));
    for n in ["ASensor_getType", "ASensor_getHandle"] { r.f(n, |_, c| Ok(kind(x!(c, 0)).map_or(-1, |k| k.ty) as u32 as u64)); }
    r.f("ASensor_getMinDelay", |_, c| Ok(kind(x!(c, 0)).map_or(0, |_| FAST as u64)));
    r.f("ASensor_getResolution", |_, c| { let v = kind(x!(c, 0)).map_or(0., |k| k.step); float(c, v) });
    for n in ["ASensor_getFifoMaxEventCount", "ASensor_getFifoReservedEventCount", "ASensor_getReportingMode", "ASensor_isWakeUpSensor"] { r.f(n, |_, _| Ok(0)); }
    // manager, looper, ident, callback, data
    r.f("ASensorManager_createEventQueue", |vm, c| {
        let (l, ident, call, data) = (x!(c, 1) as usize, x!(c, 2) as i32, x!(c, 3), x!(c, 4));
        if l == 0 || l >= vm.ext.fw.loopers.len() { return Ok(0); }
        let fd = vm.ext.files.add(OpenFile { kind: FKind::Event(0), pos: 0, flags: 0, path: String::new() });
        vm.ext.fw.loopers[l].fds.push(Watch { fd, ident: if call != 0 { -2 } else { ident }, call, data });
        Ok(open(vm, Ear::Native { fd, wait: VecDeque::new() }))
    });
    r.f("ASensorManager_destroyEventQueue", |vm, c| { close(vm, x!(c, 1)); Ok(0) });
    // a rate can be set before the sensor is on or after it
    fn every(vm: &mut Vm, q: u64, s: u64, us: Option<i32>) -> NRes { Ok(kind(s).map_or(-22, |k| listen(vm, q, k.ty, us)) as u32 as u64) }
    r.f("ASensorEventQueue_registerSensor", |vm, c| every(vm, x!(c, 0), x!(c, 1), Some(x!(c, 2) as i32)));
    r.f("ASensorEventQueue_enableSensor", |vm, c| {
        let (q, s) = (x!(c, 0), x!(c, 1));
        if let (Some(k), Some(q)) = (kind(s), find(vm, q)) { if q.on.iter().any(|o| o.ty == k.ty) { return Ok(0); } }
        every(vm, q, s, Some(66_667))
    });
    r.f("ASensorEventQueue_setEventRate", |vm, c| every(vm, x!(c, 0), x!(c, 1), Some(x!(c, 2) as i32)));
    r.f("ASensorEventQueue_disableSensor", |vm, c| every(vm, x!(c, 0), x!(c, 1), None));
    r.f("ASensorEventQueue_hasEvents", |vm, c| Ok(find(vm, x!(c, 0)).is_some_and(|q| matches!(&q.ear, Ear::Native { wait, .. } if !wait.is_empty())) as u64));
    // queue, place for events, how many
    r.f("ASensorEventQueue_getEvents", |vm, c| {
        let (id, p, most) = (x!(c, 0), x!(c, 1) as usize, x!(c, 2) as usize);
        let Some(Queue { ear: Ear::Native { fd, wait }, .. }) = find(vm, id) else { return Ok(-22i32 as u32 as u64) };
        let (fd, n) = (*fd, wait.len().min(most));
        for (i, (ty, v, at)) in wait.drain(..n).enumerate() {
            // ASensorEvent: version (its size), sensor, type, 0, time, sixteen numbers, flags, 0
            let mut e = [0u32; 26];
            (e[0], e[1], e[2], e[4], e[5]) = (104, ty as u32, ty as u32, at as u32, (at >> 32) as u32);
            for (e, v) in e[6..].iter_mut().zip(&v) { *e = v.to_bits(); }
            // vectors say how sure they are behind their three numbers
            if matches!(ty, 1..=4 | 9 | 10) { e[9] = 3; }
            unsafe { std::ptr::copy_nonoverlapping(e.as_ptr() as *const u8, (p + i * 104) as *mut u8, 104); }
        }
        let empty = matches!(find(vm, id), Some(Queue { ear: Ear::Native { wait, .. }, .. }) if wait.is_empty());
        if empty { flag(vm, fd, false); }
        Ok(n as u64)
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    fn close(a: Values, b: [f32; 3]) -> bool { (0..3).all(|i| (a[i] - b[i]).abs() < 0.01) }
    #[test]
    fn as_a_phone_says_it() {
        let h = std::f32::consts::FRAC_1_SQRT_2;
        let at = |q| Motion { acc: [0., 0., G], gyro: [0.; 3], q };
        // flat on a table, the top to the north
        let m = at([0., 0., 0., 1.]);
        assert!(close(values(&m, 9), [0., 0., G]) && close(values(&m, 10), [0.; 3]) && close(values(&m, 2), [0., 22., -42.]) && close(values(&m, 3), [0.; 3]));
        // held upright: the way up is that of the screen
        let m = at([h, 0., 0., h]);
        assert!(close(values(&m, 9), [0., G, 0.]) && close(values(&m, 3), [0., -90., 0.]));
        // the top to the west, and to the east
        assert!((values(&at([0., 0., h, h]), 3)[0] - 270.).abs() < 0.01 && (values(&at([0., 0., -h, h]), 3)[0] - 90.).abs() < 0.01);
        // the right side down
        assert!(close(values(&at([0., h, 0., h]), 9), [-G, 0., 0.]));
    }
}
