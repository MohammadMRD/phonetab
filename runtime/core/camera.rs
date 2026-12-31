//! The camera. The host hands over what its camera sees the way the sensor of a phone would see it: wide, and turned as the sensor sits in the device. tinydroid.Cam
//! says who gets each picture. A window or a texture gets it upright, as a phone shows it after it has turned the buffer; an ImageReader gets it as it is, in the
//! colours of cameras (BT.601, full range), or as the bytes of a JPEG. The pictures of the framework's metadata and of the old Camera are Java's business too.
use super::codec::ours;
use super::graphics::new_bitmap;
use super::hard::YUV;
use super::view::*;
use crate::gfx::paint::*;
use crate::video::Frame;
use crate::heap::Ref;
use crate::vm::*;
use std::rc::Rc;

/// The last picture of the sensor (RGBA), and what was made of it already: turned (`how`), or in the colours of a camera at some size
#[derive(Default)]
pub struct Cam { px: Vec<u8>, w: usize, h: usize, turned: Vec<(u32, Rc<Bmp>)>, yuv: Vec<Rc<Frame>> }

/// The middle of a picture, as much as fits into w x h, at that size
fn fit(px: &[u8], sw: usize, sh: usize, w: usize, h: usize) -> std::borrow::Cow<'_, [u8]> {
    if (sw, sh) == (w, h) { return px.into(); }
    // a 16th of a point is exact enough, and the numbers stay small
    let k = (sw * 4096 / w).min(sh * 4096 / h);
    let (x0, y0) = ((sw * 4096 - k * w) / 2 + k / 2, (sh * 4096 - k * h) / 2 + k / 2);
    let mut o = Vec::with_capacity(w * h * 4);
    for y in 0..h { let l = &px[((y0 + y * k) >> 12).min(sh - 1) * sw * 4..]; for x in 0..w { let i = ((x0 + x * k) >> 12).min(sw - 1) * 4; o.extend_from_slice(&l[i..i + 4]); } }
    o.into()
}
/// Left and right change places (4), then so many quarters with the clock (0 to 3). Returns the new width and height as well.
fn turn(px: &[u8], w: usize, h: usize, how: u32) -> (Vec<u8>, usize, usize) {
    let (q, flip) = (how & 3, how & 4 != 0);
    let (tw, th) = if q & 1 != 0 { (h, w) } else { (w, h) };
    let (w, h) = (w as isize, h as isize);
    let mut o = vec![0u8; px.len()];
    for (y, l) in o.chunks_exact_mut(tw * 4).enumerate() {
        let y = y as isize;
        // where the first point of this line is in the picture, and how far it is to the next
        let (x0, y0, step) = match q { 0 => (0, y, 1), 1 => (y, h - 1, -w), 2 => (w - 1, h - 1 - y, -1), _ => (w - 1 - y, 0, w) };
        let (x0, step) = if flip { (w - 1 - x0, if q & 1 != 0 { step } else { -step }) } else { (x0, step) };
        let mut at = y0 * w + x0;
        for p in l.chunks_exact_mut(4) { p.copy_from_slice(&px[at as usize * 4..][..4]); at += step; }
    }
    (o, tw, th)
}
/// The colours of a camera: brightness for every point, and for every four of them what they have of blue and red (JFIF)
fn yuv(px: &[u8], w: usize, h: usize) -> Rc<Frame> {
    let mut f = Frame::empty(w, w, h);
    if let Some(f) = Rc::get_mut(&mut f) { f.full = true; f.bt709 = false; }
    let ((u, c), (v, _)) = (f.plane(1), f.plane(2));
    let o = unsafe { std::slice::from_raw_parts_mut(f.px.as_ptr() as *mut u8, f.bytes()) };
    for (p, y) in px.chunks_exact(4).zip(o[..w * h].iter_mut()) { *y = ((77 * p[0] as u32 + 150 * p[1] as u32 + 29 * p[2] as u32 + 128) >> 8) as u8; }
    for y in 0..h / 2 {
        let (a, b) = (&px[y * 2 * w * 4..][..w * 4], &px[(y * 2 + 1) * w * 4..][..w * 4]);
        for (x, (a, b)) in a.chunks_exact(8).zip(b.chunks_exact(8)).enumerate() {
            let s = |k: usize| (a[k] as i32 + a[k + 4] as i32 + b[k] as i32 + b[k + 4] as i32 + 2) >> 2;
            let (r, g, b) = (s(0), s(1), s(2));
            o[u + y * c + x] = ((-43 * r - 85 * g + 128 * b + 128) >> 8).clamp(-128, 127) as u8 ^ 128;
            o[v + y * c + x] = ((128 * r - 107 * g - 21 * b + 128) >> 8).clamp(-128, 127) as u8 ^ 128;
        }
    }
    f
}
impl Cam {
    fn upright(&mut self, how: u32) -> Rc<Bmp> {
        if let Some(b) = self.turned.iter().find(|t| t.0 == how) { return b.1.clone(); }
        let (px, w, h) = turn(&self.px, self.w, self.h, how);
        let b = Bmp::with(w as i32, h as i32, Fmt::Rgba, px);
        b.opaque.set(true);
        let b = Rc::new(b);
        self.turned.push((how, b.clone()));
        b
    }
    fn colours(&mut self, w: usize, h: usize) -> Rc<Frame> {
        let (w, h) = (w & !1, h & !1);
        if let Some(f) = self.yuv.iter().find(|f| f.crop[2] == w && f.crop[3] == h) { return f.clone(); }
        let f = yuv(&fit(&self.px, self.w, self.h, w, h), w, h);
        self.yuv.push(f.clone());
        f
    }
}
/// The sensor has seen this: w x h points of four bytes. Nothing: the host may not look, or has no camera after all.
pub fn seen(vm: &mut Vm, px: Option<(Vec<u8>, usize, usize)>) {
    let (px, w, h) = px.filter(|p| p.1 > 0 && p.2 > 0 && p.0.len() >= p.1 * p.2 * 4).unwrap_or_default();
    vm.ext.fw.cam = Cam { px, w, h, ..Default::default() };
    crate::machine::tell(vm, "Ltinydroid/Cam;", "seen(Ljava/lang/String;)V", &if w == 0 { String::new() } else { format!("{w} {h}") });
}
fn surf(vm: &Vm, o: Ref) -> Option<SurfRc> { let h = if o == 0 { 0 } else { vm.get_field(o, "mNativeObject") as usize }; if h == 0 { None } else { Some(unsafe { &*(h as *const SurfRc) }.clone()) } }
/// What a surface is for the camera: gone (0), a window (1), a texture (2), an ImageReader for the colours of a camera (3), for a JPEG (4) or for something else (5); and its size
fn look(s: &Surf) -> [i32; 3] { [if s.dead || s.id == 0 { 0 } else { match &s.line { Some(l) if l.fmt == YUV => 3, Some(l) if l.fmt == 0x100 || l.fmt == 0x21 => 4, Some(_) => 5, None if s.st != 0 => 2, None => 1 } }, s.w, s.h] }

pub fn register(n: &mut Nats) {
    fn meta(vm: &mut Vm, a: A) -> NRes { ours(vm, a, "Ltinydroid/CamMeta;") }
    n.class("Landroid/hardware/camera2/impl/CameraMetadataNative;");
    for s in ["nativeAllocate", "nativeAllocateCopy", "nativeClose", "nativeDump", "nativeGetAllVendorKeys", "nativeGetEntryCount", "nativeGetTagFromKey", "nativeGetTagFromKeyLocal", "nativeGetTypeFromTag", "nativeGetTypeFromTagLocal", "nativeIsEmpty", "nativeReadFromParcel", "nativeReadValues",
        "nativeSetupGlobalVendorTagDescriptor", "nativeSwap", "nativeWriteToParcel", "nativeWriteValues"] { n.n(s, meta); }
    fn old(vm: &mut Vm, a: A) -> NRes { ours(vm, a, "Ltinydroid/CamOld;") }
    n.class("Landroid/hardware/Camera;");
    for s in ["_addCallbackBuffer", "_enableShutterSound", "_getCameraInfo", "_startFaceDetection", "_stopFaceDetection", "_stopPreview", "enableFocusMoveCallback", "getNumberOfCameras", "native_autoFocus", "native_cancelAutoFocus", "native_getParameters", "native_release", "native_setParameters", "native_setup",
        "native_takePicture", "setHasPreviewCallback", "setPreviewCallbackSurface", "getAudioRestriction", "lock", "previewEnabled", "reconnect", "setAudioRestriction", "setDisplayOrientation", "setPreviewSurface", "setPreviewTexture", "startPreview", "startSmoothZoom", "stopSmoothZoom", "unlock"] { n.n(s, old); }

    // what the framework asks about a surface before it gives it to a camera: the format as the hardware names it, what its numbers mean, its size, who it is and who reads it
    n.class("Landroid/hardware/camera2/legacy/LegacyCameraDevice;");
    fn seen_as(vm: &mut Vm, a: A, f: fn(&Surf, i32) -> i32) -> NRes { let Some(s) = surf(vm, a.r(0)) else { return Ok(-22i32 as u32 as u64) }; let s = s.borrow(); let k = look(&s)[0]; Ok(if k == 0 { -22 } else { f(&s, k) } as u32 as u64) }
    n.n("nativeDetectSurfaceType", |vm, a| seen_as(vm, a, |s, k| match k { 4 => 0x21, 3 | 5 => s.line.as_ref().map_or(0x22, |l| l.fmt), _ => 0x22 }));
    n.n("nativeDetectSurfaceDataspace", |vm, a| seen_as(vm, a, |_, k| if k == 4 { 0x8c2_0000 } else { 0 }));
    n.n("nativeDetectSurfaceUsageFlags", |vm, a| seen_as(vm, a, |_, k| if k < 3 { 0x900 } else { 3 }));
    n.n("nativeGetSurfaceId", |vm, a| Ok(surf(vm, a.r(0)).map_or(0, |s| s.borrow().id)));
    n.n("nativeDetectSurfaceDimens", |vm, a| { let Some(l) = surf(vm, a.r(0)).map(|s| look(&s.borrow())).filter(|l| l[0] != 0) else { return Ok(-22i32 as u32 as u64) }; vm.heap.w32(a.r(1), 8, l[1] as u32); vm.heap.w32(a.r(1), 12, l[2] as u32); Ok(0) });

    n.class("Ltinydroid/Cam;");
    n.n("look", |vm, a| { let l = surf(vm, a.r(0)).map_or([0; 3], |s| look(&s.borrow())); Ok(vm.arr_ints(&l) as u64) });
    n.n("put", |vm, a| {
        // surface, how to turn it for somebody who shows it, when it was taken. False: it is gone, there is no picture, or its reader has no room
        let (Some(s), now) = (surf(vm, a.r(0)), vm.host.now()) else { return Ok(0) };
        let (l, full) = { let s = s.borrow(); (look(&s), s.line.as_ref().is_some_and(|l| l.full(now))) };
        let c = &mut vm.ext.fw.cam;
        if l[0] == 0 || l[0] == 4 || full || c.w == 0 { return Ok(0); }
        let b = match l[0] { 3 => Rc::new(Bmp::video(c.colours(l[1] as usize, l[2] as usize).shot())), 5 => { let (w, h) = (l[1] as usize, l[2] as usize); let b = Bmp::with(w as i32, h as i32, Fmt::Rgba, fit(&c.px, c.w, c.h, w, h).into_owned()); b.opaque.set(true); Rc::new(b) } _ => c.upright(a.u(1)) };
        queue_at(vm, &s, b, a.j(2));
        Ok(1)
    });
    n.n("blob", |vm, a| {
        // an ImageReader for JPEGs gets the bytes of one
        let (Some(s), now) = (surf(vm, a.r(0)), vm.host.now()) else { return Ok(0) };
        if s.borrow().dead || s.borrow().line.as_ref().map_or(true, |l| l.full(now)) { return Ok(0); }
        let d = vm.heap.bytes(a.r(1)).to_vec();
        queue_at(vm, &s, Rc::new(Bmp::with(d.len() as i32, 1, Fmt::A8, d)), a.j(2));
        Ok(1)
    });
    n.n("picture", |vm, a| {
        // the middle of the picture at this size, then turned: a Bitmap, or null as long as there is nothing
        let (c, w, h) = (&vm.ext.fw.cam, a.u(0) as usize, a.u(1) as usize);
        if c.w == 0 || w == 0 || h == 0 { return Ok(0); }
        let (px, w, h) = turn(&fit(&c.px, c.w, c.h, w, h), w, h, a.u(2));
        let b = Bmp::with(w as i32, h as i32, Fmt::Rgba, px);
        b.opaque.set(true);
        new_bitmap(vm, b, 0, None, false)
    });
    n.n("nv21", |vm, a| {
        // the same as the old Camera hands it out: brightness, then red and blue in turns
        let (w, h) = (a.u(1) as usize & !1, a.u(2) as usize & !1);
        if vm.ext.fw.cam.w == 0 || w == 0 || h == 0 || (vm.heap.len(a.r(0)) as usize) < w * h * 3 / 2 { return Ok(0); }
        let f = vm.ext.fw.cam.colours(w, h);
        let o = unsafe { std::slice::from_raw_parts_mut(vm.heap.ptr(a.r(0)).add(8), w * h * 3 / 2) };
        let ((u, _), (v, _)) = (f.plane(1), f.plane(2));
        o[..w * h].copy_from_slice(&f.px[..w * h]);
        for (i, p) in o[w * h..].chunks_exact_mut(2).enumerate() { p[0] = f.px[v + i]; p[1] = f.px[u + i]; }
        Ok(1)
    });
}
#[cfg(test)]
mod tests {
    use super::*;
    /// 3 x 2 points that are all different: red says where each one was
    fn six() -> Vec<u8> { (0..6u8).flat_map(|i| [i, 0, 0, 255]).collect() }
    fn reds(p: &[u8]) -> Vec<u8> { p.chunks(4).map(|p| p[0]).collect() }
    #[test]
    fn turns_with_the_clock_after_it_has_mirrored() {
        let t = |how| { let (p, w, h) = turn(&six(), 3, 2, how); (reds(&p), w, h) };
        assert_eq!(t(0), (vec![0, 1, 2, 3, 4, 5], 3, 2));
        assert_eq!(t(1), (vec![3, 0, 4, 1, 5, 2], 2, 3));
        assert_eq!(t(2), (vec![5, 4, 3, 2, 1, 0], 3, 2));
        assert_eq!(t(3), (vec![2, 5, 1, 4, 0, 3], 2, 3));
        assert_eq!(t(4), (vec![2, 1, 0, 5, 4, 3], 3, 2));
        // mirrored, then a quarter: the first line of the mirror image is the right column from the top
        assert_eq!(t(5), (vec![5, 2, 4, 1, 3, 0], 2, 3));
        assert_eq!(t(6), (vec![3, 4, 5, 0, 1, 2], 3, 2));
        assert_eq!(t(7), (vec![0, 3, 1, 4, 2, 5], 2, 3));
    }
    #[test]
    fn takes_the_middle() {
        // from 4 x 2 to 2 x 2: the two columns in the middle
        let p: Vec<u8> = (0..8u8).flat_map(|i| [i, 0, 0, 255]).collect();
        assert_eq!(reds(&fit(&p, 4, 2, 2, 2)), [1, 2, 5, 6]);
        assert_eq!(reds(&fit(&p, 4, 2, 2, 1)), [5, 7]);
    }
    #[test]
    fn colours_of_a_camera() {
        // red, green, blue, white and black, as JFIF has them
        for (c, want) in [([255, 0, 0], [76, 85, 255]), ([0, 255, 0], [149, 43, 21]), ([0, 0, 255], [29, 255, 107]), ([255, 255, 255], [255, 128, 128]), ([0, 0, 0], [0, 128, 128])] {
            let p: Vec<u8> = (0..4).flat_map(|_| [c[0], c[1], c[2], 255]).collect();
            let f = yuv(&p, 2, 2);
            let got = [f.px[0], f.px[f.plane(1).0], f.px[f.plane(2).0]];
            for k in 0..3 { assert!((got[k] as i32 - want[k]).abs() <= 1, "{c:?}: {got:?}"); }
        }
    }
}
