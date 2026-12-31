package tinydroid;

import android.graphics.Bitmap;
import android.graphics.SurfaceTexture;
import android.hardware.Camera;
import android.os.SystemClock;
import android.system.OsConstants;
import android.view.Surface;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;

/**
 * The old Camera of android.hardware, in place of its natives (core/src/fw/camera.rs). It shows what the sensor sees on a surface, turned as setDisplayOrientation says,
 * hands it to a callback as NV21, and takes photos as JPEGs. The app hears everything through the handler that Camera has made for that.
 */
final class CamOld implements Cam.Eye {
    private static final int ERROR = 1, SHUTTER = 2, FOCUS = 4, FRAME = 0x10, RAW = 0x80, JPEG = 0x100;
    private static final java.util.WeakHashMap<Camera, CamOld> all = new java.util.WeakHashMap<>();
    private static java.lang.reflect.Method post;
    /** The WeakReference to the Camera, as its handler wants it */
    private final Object ref; private final int id;
    private final LinkedHashMap<String, String> set = new LinkedHashMap<>();
    private final ArrayDeque<byte[]> spare = new ArrayDeque<>();
    private Surface to, film;
    /** It shows; somebody wants the next picture, in buffers of his own; kinds of news about a photo that is due (0: none); quarters to turn what is shown */
    private boolean on, calls, own; private int shot, turn;
    private CamOld(Object ref, int id) { this.ref = ref; this.id = id; parse(defaults(), set); }

    /** What Camera.Parameters begins with */
    static String defaults() {
        StringBuilder s = new StringBuilder();
        for (int[] z : Cam.SIZES) s.append(s.length() == 0 ? "" : ",").append(z[0]).append('x').append(z[1]);
        return "preview-size=1280x720;preview-size-values=" + s + ";picture-size=1920x1080;picture-size-values=" + s + ";video-size=1280x720;video-size-values=" + s + ";preferred-preview-size-for-video=1280x720"
            + ";preview-format=yuv420sp;preview-format-values=yuv420sp;video-frame-format=yuv420sp;preview-frame-rate=30;preview-frame-rate-values=15,30;preview-fps-range=15000,30000;preview-fps-range-values=(15000,30000),(30000,30000)"
            + ";picture-format=jpeg;picture-format-values=jpeg;jpeg-quality=90;jpeg-thumbnail-width=160;jpeg-thumbnail-height=120;jpeg-thumbnail-size-values=0x0,160x120;jpeg-thumbnail-quality=90;rotation=0"
            + ";focus-mode=auto;focus-mode-values=auto,continuous-picture,continuous-video;focus-distances=0.1,0.5,Infinity;max-num-focus-areas=0;max-num-metering-areas=0;focal-length=4.0;horizontal-view-angle=62;vertical-view-angle=37"
            + ";whitebalance=auto;whitebalance-values=auto;effect=none;effect-values=none;antibanding=auto;antibanding-values=auto;scene-mode=auto;scene-mode-values=auto"
            + ";exposure-compensation=0;max-exposure-compensation=0;min-exposure-compensation=0;exposure-compensation-step=0;zoom-supported=false;smooth-zoom-supported=false"
            + ";auto-exposure-lock-supported=false;auto-whitebalance-lock-supported=false;video-snapshot-supported=false;video-stabilization-supported=false;recording-hint=false;max-num-detected-faces-hw=0;max-num-detected-faces-sw=0";
    }
    private static void parse(String s, LinkedHashMap<String, String> to) { for (String p : s.split(";")) { int i = p.indexOf('='); if (i > 0) to.put(p.substring(0, i), p.substring(i + 1)); } }
    private static synchronized CamOld of(Camera c) { CamOld o = all.get(c); if (o == null) throw new RuntimeException("Camera is being used after Camera.release() was called"); return o; }
    private int[] size(String key) { String s = set.get(key); int i = s.indexOf('x'); return new int[] { Integer.parseInt(s.substring(0, i)), Integer.parseInt(s.substring(i + 1)) }; }
    private void tell(int what, int a, Object o) {
        try {
            if (post == null) { post = Camera.class.getDeclaredMethod("postEventFromNative", Object.class, int.class, int.class, int.class, Object.class); post.setAccessible(true); }
            post.invoke(null, ref, what, a, 0, o);
        } catch (ReflectiveOperationException e) { throw new IllegalStateException(e); }
    }
    /** The sensor is told what is wanted now: a photo, pictures to show, or nothing. */
    private void ask() { int[] s = shot != 0 ? size("picture-size") : on ? size("preview-size") : new int[2]; Cam.want(this, s[0], s[1]); }

    public synchronized void frame(int w, int h) {
        long now = SystemClock.elapsedRealtimeNanos();
        int[] s = size(shot != 0 ? "picture-size" : "preview-size");
        if (s[0] != w || s[1] != h) return;
        if (shot != 0) {
            int kinds = shot;
            String turn = set.get("rotation"), q = set.get("jpeg-quality");
            Bitmap b = Cam.picture(w, h, turn == null ? 0 : Integer.parseInt(turn) / 90 & 3);
            java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
            b.compress(Bitmap.CompressFormat.JPEG, q == null ? 90 : Integer.parseInt(q), o);
            b.recycle();
            // after a photo nothing is shown until the app asks for it again
            shot = 0; on = false; ask();
            if ((kinds & SHUTTER) != 0) tell(SHUTTER, 0, null);
            if ((kinds & RAW) != 0) tell(RAW, 0, null);
            if ((kinds & JPEG) != 0) tell(JPEG, 0, o.toByteArray());
        } else if (on) {
            if (to != null) Cam.put(to, turn | (id == 0 ? 0 : 4), now);
            // a film gets it as the sensor has it, and says itself how it has to be turned
            if (film != null) Cam.put(film, 0, now);
            if (!calls) return;
            byte[] b = own ? spare.poll() : new byte[w * h * 3 / 2];
            if (b == null || !Cam.nv21(b, w, h)) return;
            // Camera asks again for every picture, unless the buffers are the app's own: then those set the pace
            if (!own) calls = false;
            tell(FRAME, 0, b);
        }
    }
    public synchronized void lost(boolean taken) { on = false; shot = 0; tell(ERROR, taken ? Camera.CAMERA_ERROR_EVICTED : 3, null); }

    static int getNumberOfCameras() { return Cam.there() ? 2 : 0; }
    static void _getCameraInfo(int id, Camera.CameraInfo i) { if (!Cam.there() || id < 0 || id > 1) throw new RuntimeException("Fail to get camera info"); i.facing = id; i.orientation = Cam.turned(id); i.canDisableShutterSound = true; }
    static int native_setup(Camera c, Object ref, int id, int hal, String pkg) {
        if (!Cam.there() || id < 0 || id > 1) return -OsConstants.ENODEV;
        if (!Cam.may()) return -OsConstants.EACCES;
        CamOld o = new CamOld(ref, id);
        synchronized (CamOld.class) { all.put(c, o); }
        Cam.own(o, id);
        return 0;
    }
    static void native_release(Camera c) { CamOld o; synchronized (CamOld.class) { o = all.remove(c); } if (o != null) { synchronized (o) { o.on = false; o.shot = 0; } Cam.drop(o); } }
    static String native_getParameters(Camera c) { CamOld o = of(c); synchronized (o) { StringBuilder s = new StringBuilder(); for (java.util.Map.Entry<String, String> e : o.set.entrySet()) s.append(s.length() == 0 ? "" : ";").append(e.getKey()).append('=').append(e.getValue()); return s.toString(); } }
    static void native_setParameters(Camera c, String s) {
        CamOld o = of(c);
        LinkedHashMap<String, String> n = new LinkedHashMap<>();
        parse(s, n);
        synchronized (o) {
            // what cannot be made is refused, as a phone does
            for (String k : new String[] { "preview-size", "picture-size", "preview-format", "picture-format" }) { String v = n.get(k); if (v != null && !java.util.Arrays.asList(o.set.get(k + "-values").split(",")).contains(v)) throw new RuntimeException("setParameters failed"); }
            o.set.putAll(n);
            if (o.on) o.ask();
        }
    }
    static void setPreviewSurface(Camera c, Surface s) { CamOld o = of(c); synchronized (o) { o.to = s; } }
    static void setPreviewTexture(Camera c, SurfaceTexture t) { CamOld o = of(c); synchronized (o) { o.to = t == null ? null : new Surface(t); } }
    static void setPreviewCallbackSurface(Camera c, Surface s) { }
    /** A MediaRecorder wants the pictures as well, or no longer (null). */
    static void record(Camera c, Surface s) { CamOld o; synchronized (CamOld.class) { o = all.get(c); } if (o != null) synchronized (o) { o.film = s; if (s != null && !o.on) { o.on = true; o.ask(); } } }
    static void startPreview(Camera c) { CamOld o = of(c); synchronized (o) { o.on = true; o.ask(); } }
    static void _stopPreview(Camera c) { CamOld o = of(c); synchronized (o) { o.on = false; o.ask(); } }
    static boolean previewEnabled(Camera c) { return of(c).on; }
    static void setHasPreviewCallback(Camera c, boolean there, boolean own) { CamOld o = of(c); synchronized (o) { o.calls = there; o.own = own; if (!there) o.spare.clear(); } }
    static void _addCallbackBuffer(Camera c, byte[] b, int kind) { CamOld o = of(c); synchronized (o) { if (kind == FRAME) o.spare.add(b); } }
    static void native_takePicture(Camera c, int kinds) { CamOld o = of(c); synchronized (o) { if (!o.on) throw new RuntimeException("takePicture failed"); o.shot = kinds | 0x1000; o.ask(); } }
    static void native_autoFocus(Camera c) { of(c).tell(FOCUS, 1, null); }
    static void native_cancelAutoFocus(Camera c) { of(c); }
    static void setDisplayOrientation(Camera c, int degrees) { CamOld o = of(c); synchronized (o) { o.turn = degrees / 90 & 3; } }
    static boolean _enableShutterSound(Camera c, boolean on) { return true; }
    static void _startFaceDetection(Camera c, int kind) { throw new RuntimeException("start face detection failed"); }
    static void _stopFaceDetection(Camera c) { }
    static void enableFocusMoveCallback(Camera c, int on) { }
    static void startSmoothZoom(Camera c, int to) { throw new RuntimeException("start smooth zoom failed"); }
    static void stopSmoothZoom(Camera c) { }
    static void lock(Camera c) { }
    static void unlock(Camera c) { }
    static void reconnect(Camera c) { of(c); }
    static int getAudioRestriction(Camera c) { return 0; }
    static void setAudioRestriction(Camera c, int mode) { }
}
