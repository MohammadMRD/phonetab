package tinydroid;

import android.graphics.Bitmap;
import android.graphics.Rect;
import android.hardware.CameraInfo;
import android.hardware.CameraStatus;
import android.hardware.ICameraService;
import android.hardware.ICameraServiceListener;
import android.hardware.camera2.*;
import android.hardware.camera2.impl.CameraMetadataNative;
import android.hardware.camera2.impl.CaptureResultExtras;
import android.hardware.camera2.impl.PhysicalCaptureResultInfo;
import android.hardware.camera2.params.OutputConfiguration;
import android.hardware.camera2.params.StreamConfiguration;
import android.hardware.camera2.params.StreamConfigurationDuration;
import android.hardware.camera2.utils.SubmitInfo;
import android.os.*;
import android.util.*;
import android.view.Surface;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

/**
 * The camera service. There are two cameras if the host has one to offer: "0" looks away from whoever holds the device and "1" at him; on a computer both are its one
 * camera. Their sensors lie on their sides as in nearly every phone, so a picture is wide when the device is held upright, and has to be turned by 90 or 270 degrees.
 *
 * The host looks only while somebody who has opened a camera asks for pictures, and it may refuse: then the app hears that the camera is disabled. One picture comes at a
 * time, on the main thread; the next one is asked for when this one has gone to whoever it was for (core/src/fw/camera.rs), so a busy app gets fewer of them.
 */
abstract class Cam extends ICameraService.Stub {
    /** Who gets the pictures: a camera that an app has opened here, an old Camera (CamOld), or the screen that takes a photo for an app (Snap). One at a time. */
    interface Eye {
        /** The sensor has a new picture of this size. */
        void frame(int w, int h);
        /** There will be no more: somebody else has the camera now, or the host does not let us look. */
        void lost(boolean taken);
    }
    /** What the sensors can make, the biggest first */
    static final int[][] SIZES = { { 1920, 1080 }, { 1280, 720 }, { 640, 480 }, { 320, 240 } };
    static boolean there() { return SystemProperties.getBoolean("tinydroid.cam", false); }
    static boolean may() { return Pm.granted.contains(android.Manifest.permission.CAMERA); }
    static int turned(int id) { return id == 0 ? 90 : 270; }

    /** {gone 0, window 1, texture 2, reader of camera colours 3, of JPEGs 4, of something else 5; width; height} */
    static native int[] look(Surface s);
    /** The last picture goes to a surface. `how`: for those who show it, quarters to turn it with the clock, and 4 to mirror it before. False: it did not get there. */
    static native boolean put(Surface s, int how, long at);
    static native boolean blob(Surface s, byte[] jpeg, long at);
    /** The middle of the last picture at this size, then turned */
    static native Bitmap picture(int w, int h, int how);
    static native boolean nv21(byte[] to, int w, int h);

    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final List<ICameraServiceListener> ears = new java.util.concurrent.CopyOnWriteArrayList<>();
    private static Eye eye; private static int which = -1, wide, high; private static String said = "cam 0";
    private static final Runnable OFF = () -> say("cam 0");
    private static synchronized void say(String s) { if (!s.equals(said)) Sys.host(said = s); }
    static void later(Runnable r) { main.post(r); }

    /** How somebody who shows the picture of this camera has to turn it so that it stands upright on a screen that is turned by `d` quarters; the one in front is a mirror. */
    static int how(int id, int d) { return (1 - d & 3) | (id == 0 ? 0 : 4); }
    /** The smallest size of the sensor that is enough for this */
    static int[] size(int w, int h) { int[] r = SIZES[0]; for (int[] s : SIZES) if (s[0] >= Math.max(w, h) && s[1] >= Math.min(w, h)) r = s; return r; }
    /** This one has the camera from now on. */
    static void own(Eye who, int id) {
        Eye old;
        synchronized (Cam.class) { old = eye; eye = who; int was = which; which = id; main.removeCallbacks(OFF); say("cam 0"); later(() -> { if (was >= 0 && was != id) status(was, true); status(id, false); }); }
        if (old != null && old != who) old.lost(true);
    }
    /** And no longer. */
    static synchronized void drop(Eye who) { if (eye != who) return; int was = which; eye = null; which = -1; main.removeCallbacks(OFF); say("cam 0"); later(() -> status(was, true)); }
    /** It wants pictures of this size from now on, or none for now (0). The host goes on for a moment: an app that takes a photo stops the pictures for its screen and asks for one more. */
    static synchronized void want(Eye who, int w, int h) {
        if (eye != who) return;
        if (w == 0) { if (!main.hasCallbacks(OFF)) main.postDelayed(OFF, 400); return; }
        main.removeCallbacks(OFF);
        wide = w; high = h;
        // the sensor sees what is upright for the host turned against the clock
        int d = Sys.display()[4];
        say("cam 1 " + which + " " + w + " " + h + " " + (which == 0 ? 1 - d & 3 : 3 + d & 3));
    }
    /** Called by the runtime on the main thread: the sensor has a picture ("w h"), or the host does not let us look (""). */
    static void seen(String s) {
        Eye e;
        synchronized (Cam.class) { e = eye; if (e == null || said.equals("cam 0")) return; if (s.isEmpty()) { eye = null; int was = which; which = -1; say("cam 0"); later(() -> status(was, true)); } }
        if (s.isEmpty()) { e.lost(false); return; }
        int i = s.indexOf(' ');
        try { e.frame(Integer.parseInt(s.substring(0, i)), Integer.parseInt(s.substring(i + 1))); } catch (RuntimeException x) { Log.w("tinydroid", "camera", x); }
        // the device may have been turned meanwhile
        synchronized (Cam.class) { if (eye == e && !said.equals("cam 0") && !main.hasCallbacks(OFF)) want(e, wide, high); if (!said.equals("cam 0")) Sys.host("cam -1"); }
    }
    private static void status(int id, boolean free) { for (ICameraServiceListener l : ears) try { l.onStatusChanged(free ? ICameraServiceListener.STATUS_PRESENT : ICameraServiceListener.STATUS_NOT_AVAILABLE, "" + id); } catch (RemoteException e) { } }
    private static int number(String id) { if ("0".equals(id)) return 0; if ("1".equals(id)) return 1; throw new ServiceSpecificException(ERROR_ILLEGAL_ARGUMENT, "No camera " + id); }

    // ---- what a camera says about itself ----
    private static final CameraMetadataNative[] about = new CameraMetadataNative[2];
    private static int[] tags(CameraMetadataNative m) { return CamMeta.tags(m.getMetadataPtr()); }
    /** What a request begins with: 1 for the screen, 2 for a photo, 3 for a video, 4 for a photo while a video is taken */
    private static CameraMetadataNative template(int kind) {
        CameraMetadataNative m = new CameraMetadataNative();
        m.set(CaptureRequest.CONTROL_CAPTURE_INTENT, kind);
        m.set(CaptureRequest.CONTROL_MODE, CameraMetadata.CONTROL_MODE_AUTO);
        m.set(CaptureRequest.CONTROL_AE_MODE, CameraMetadata.CONTROL_AE_MODE_ON);
        m.set(CaptureRequest.CONTROL_AE_LOCK, false);
        m.set(CaptureRequest.CONTROL_AE_EXPOSURE_COMPENSATION, 0);
        m.set(CaptureRequest.CONTROL_AE_ANTIBANDING_MODE, CameraMetadata.CONTROL_AE_ANTIBANDING_MODE_AUTO);
        m.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, new Range<>(kind == 3 || kind == 4 ? 30 : 15, 30));
        m.set(CaptureRequest.CONTROL_AE_PRECAPTURE_TRIGGER, CameraMetadata.CONTROL_AE_PRECAPTURE_TRIGGER_IDLE);
        m.set(CaptureRequest.CONTROL_AF_MODE, kind == 3 || kind == 4 ? CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_VIDEO : CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
        m.set(CaptureRequest.CONTROL_AF_TRIGGER, CameraMetadata.CONTROL_AF_TRIGGER_IDLE);
        m.set(CaptureRequest.CONTROL_AWB_MODE, CameraMetadata.CONTROL_AWB_MODE_AUTO);
        m.set(CaptureRequest.CONTROL_AWB_LOCK, false);
        m.set(CaptureRequest.CONTROL_EFFECT_MODE, CameraMetadata.CONTROL_EFFECT_MODE_OFF);
        m.set(CaptureRequest.CONTROL_SCENE_MODE, CameraMetadata.CONTROL_SCENE_MODE_DISABLED);
        m.set(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE, CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_OFF);
        m.set(CaptureRequest.CONTROL_ZOOM_RATIO, 1f);
        m.set(CaptureRequest.FLASH_MODE, CameraMetadata.FLASH_MODE_OFF);
        m.set(CaptureRequest.JPEG_ORIENTATION, 0);
        m.set(CaptureRequest.JPEG_QUALITY, (byte) (kind == 2 ? 95 : 90));
        m.set(CaptureRequest.JPEG_THUMBNAIL_QUALITY, (byte) 90);
        m.set(CaptureRequest.JPEG_THUMBNAIL_SIZE, new Size(160, 120));
        m.set(CaptureRequest.LENS_FOCAL_LENGTH, 4f);
        m.set(CaptureRequest.LENS_APERTURE, 2f);
        m.set(CaptureRequest.LENS_OPTICAL_STABILIZATION_MODE, CameraMetadata.LENS_OPTICAL_STABILIZATION_MODE_OFF);
        m.set(CaptureRequest.SCALER_CROP_REGION, new Rect(0, 0, SIZES[0][0], SIZES[0][1]));
        m.set(CaptureRequest.STATISTICS_FACE_DETECT_MODE, CameraMetadata.STATISTICS_FACE_DETECT_MODE_OFF);
        m.set(CaptureRequest.NOISE_REDUCTION_MODE, CameraMetadata.NOISE_REDUCTION_MODE_FAST);
        m.set(CaptureRequest.EDGE_MODE, CameraMetadata.EDGE_MODE_FAST);
        m.set(CaptureRequest.COLOR_CORRECTION_ABERRATION_MODE, CameraMetadata.COLOR_CORRECTION_ABERRATION_MODE_FAST);
        return m;
    }
    /** What every picture says besides what was asked for. `sharp`: somebody has asked for the focus to stay. */
    private static CameraMetadataNative result(CaptureRequest r, long at, long frame, boolean sharp) {
        CameraMetadataNative m = r.getNativeCopy();
        Integer f = r.get(CaptureRequest.CONTROL_AF_MODE);
        boolean off = f == null || f == CameraMetadata.CONTROL_AF_MODE_OFF, self = !off && (f == CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_PICTURE || f == CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_VIDEO);
        m.set(CaptureResult.SENSOR_TIMESTAMP, at);
        m.set(CaptureResult.SENSOR_EXPOSURE_TIME, 16_000_000L);
        m.set(CaptureResult.SENSOR_FRAME_DURATION, 33_333_333L);
        m.set(CaptureResult.SENSOR_SENSITIVITY, 100);
        m.set(CaptureResult.SYNC_FRAME_NUMBER, frame);
        m.set(CaptureResult.REQUEST_PIPELINE_DEPTH, (byte) 1);
        m.set(CaptureResult.CONTROL_AE_STATE, CameraMetadata.CONTROL_AE_STATE_CONVERGED);
        m.set(CaptureResult.CONTROL_AWB_STATE, CameraMetadata.CONTROL_AWB_STATE_CONVERGED);
        m.set(CaptureResult.CONTROL_AF_STATE, off ? CameraMetadata.CONTROL_AF_STATE_INACTIVE : sharp ? CameraMetadata.CONTROL_AF_STATE_FOCUSED_LOCKED : self ? CameraMetadata.CONTROL_AF_STATE_PASSIVE_FOCUSED : CameraMetadata.CONTROL_AF_STATE_INACTIVE);
        m.set(CaptureResult.LENS_STATE, CameraMetadata.LENS_STATE_STATIONARY);
        m.set(CaptureResult.LENS_FOCUS_DISTANCE, 0f);
        m.set(CaptureResult.FLASH_STATE, CameraMetadata.FLASH_STATE_UNAVAILABLE);
        m.set(CaptureResult.STATISTICS_SCENE_FLICKER, CameraMetadata.STATISTICS_SCENE_FLICKER_NONE);
        return m;
    }
    private static synchronized CameraMetadataNative about(int id) {
        if (about[id] != null) return about[id];
        CameraMetadataNative m = new CameraMetadataNative();
        int[] one = { 1 }, none = { 0 };
        int w = SIZES[0][0], h = SIZES[0][1];
        m.set(CameraCharacteristics.LENS_FACING, id == 0 ? CameraMetadata.LENS_FACING_BACK : CameraMetadata.LENS_FACING_FRONT);
        m.set(CameraCharacteristics.SENSOR_ORIENTATION, turned(id));
        m.set(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL, CameraMetadata.INFO_SUPPORTED_HARDWARE_LEVEL_LIMITED);
        m.set(CameraCharacteristics.INFO_VERSION, "tinydroid");
        m.set(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES, new int[] { CameraMetadata.REQUEST_AVAILABLE_CAPABILITIES_BACKWARD_COMPATIBLE });
        m.set(CameraCharacteristics.REQUEST_PARTIAL_RESULT_COUNT, 1);
        m.set(CameraCharacteristics.REQUEST_PIPELINE_MAX_DEPTH, (byte) 4);
        // none as the sensor has them, three that are made of that, one of which may take long
        m.set(CameraCharacteristics.REQUEST_MAX_NUM_OUTPUT_STREAMS, new int[] { 0, 3, 1 });
        m.set(CameraCharacteristics.REQUEST_MAX_NUM_INPUT_STREAMS, 0);
        // as the hardware names them: whatever a screen takes (0x22), the colours of a camera (0x23) and bytes (0x21), which are a JPEG here
        ArrayList<StreamConfiguration> c = new ArrayList<>(); ArrayList<StreamConfigurationDuration> d = new ArrayList<>(), l = new ArrayList<>();
        for (int f : new int[] { 0x22, 0x23, 0x21 }) for (int[] s : SIZES) { c.add(new StreamConfiguration(f, s[0], s[1], false)); d.add(new StreamConfigurationDuration(f, s[0], s[1], 33_333_333)); l.add(new StreamConfigurationDuration(f, s[0], s[1], f == 0x21 ? 100_000_000 : 0)); }
        m.set(CameraCharacteristics.SCALER_AVAILABLE_STREAM_CONFIGURATIONS, c.toArray(new StreamConfiguration[0]));
        m.set(CameraCharacteristics.SCALER_AVAILABLE_MIN_FRAME_DURATIONS, d.toArray(new StreamConfigurationDuration[0]));
        m.set(CameraCharacteristics.SCALER_AVAILABLE_STALL_DURATIONS, l.toArray(new StreamConfigurationDuration[0]));
        m.set(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM, 1f);
        m.set(CameraCharacteristics.SCALER_CROPPING_TYPE, CameraMetadata.SCALER_CROPPING_TYPE_CENTER_ONLY);
        m.set(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE, new Range<>(1f, 1f));
        m.set(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE, new Rect(0, 0, w, h));
        m.set(CameraCharacteristics.SENSOR_INFO_PRE_CORRECTION_ACTIVE_ARRAY_SIZE, new Rect(0, 0, w, h));
        m.set(CameraCharacteristics.SENSOR_INFO_PIXEL_ARRAY_SIZE, new Size(w, h));
        m.set(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE, new SizeF(5.76f, 3.24f));
        m.set(CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE, CameraMetadata.SENSOR_INFO_TIMESTAMP_SOURCE_REALTIME);
        m.set(CameraCharacteristics.SENSOR_INFO_MAX_FRAME_DURATION, 66_666_666L);
        m.set(CameraCharacteristics.SENSOR_AVAILABLE_TEST_PATTERN_MODES, none);
        m.set(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS, new float[] { 4f });
        m.set(CameraCharacteristics.LENS_INFO_AVAILABLE_APERTURES, new float[] { 2f });
        m.set(CameraCharacteristics.LENS_INFO_AVAILABLE_OPTICAL_STABILIZATION, none);
        // it says that it can focus, and is always sharp: apps that wait for the focus before they take a photo get on
        m.set(CameraCharacteristics.LENS_INFO_MINIMUM_FOCUS_DISTANCE, 10f);
        m.set(CameraCharacteristics.LENS_INFO_HYPERFOCAL_DISTANCE, 0.5f);
        m.set(CameraCharacteristics.LENS_INFO_FOCUS_DISTANCE_CALIBRATION, CameraMetadata.LENS_INFO_FOCUS_DISTANCE_CALIBRATION_UNCALIBRATED);
        m.set(CameraCharacteristics.CONTROL_AVAILABLE_MODES, one);
        m.set(CameraCharacteristics.CONTROL_AE_AVAILABLE_MODES, one);
        m.set(CameraCharacteristics.CONTROL_AE_AVAILABLE_ANTIBANDING_MODES, new int[] { CameraMetadata.CONTROL_AE_ANTIBANDING_MODE_AUTO });
        @SuppressWarnings("unchecked") Range<Integer>[] fps = new Range[] { new Range<>(15, 30), new Range<>(30, 30) };
        m.set(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES, fps);
        m.set(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE, new Range<>(0, 0));
        m.set(CameraCharacteristics.CONTROL_AE_COMPENSATION_STEP, new Rational(1, 2));
        m.set(CameraCharacteristics.CONTROL_AE_LOCK_AVAILABLE, false);
        m.set(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES, new int[] { CameraMetadata.CONTROL_AF_MODE_AUTO, CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_VIDEO, CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_PICTURE });
        m.set(CameraCharacteristics.CONTROL_AWB_AVAILABLE_MODES, one);
        m.set(CameraCharacteristics.CONTROL_AWB_LOCK_AVAILABLE, false);
        m.set(CameraCharacteristics.CONTROL_AVAILABLE_EFFECTS, none);
        m.set(CameraCharacteristics.CONTROL_AVAILABLE_SCENE_MODES, none);
        m.set(CameraCharacteristics.CONTROL_AVAILABLE_VIDEO_STABILIZATION_MODES, none);
        // places to measure at: for the light, the colour and the focus
        m.set(CameraCharacteristics.CONTROL_MAX_REGIONS, new int[] { 0, 0, 0 });
        m.set(CameraCharacteristics.FLASH_INFO_AVAILABLE, false);
        m.set(CameraCharacteristics.JPEG_AVAILABLE_THUMBNAIL_SIZES, new Size[] { new Size(0, 0), new Size(160, 120) });
        m.set(CameraCharacteristics.STATISTICS_INFO_AVAILABLE_FACE_DETECT_MODES, none);
        m.set(CameraCharacteristics.STATISTICS_INFO_MAX_FACE_COUNT, 0);
        m.set(CameraCharacteristics.NOISE_REDUCTION_AVAILABLE_NOISE_REDUCTION_MODES, new int[] { 0, 1 });
        m.set(CameraCharacteristics.EDGE_AVAILABLE_EDGE_MODES, new int[] { 0, 1 });
        m.set(CameraCharacteristics.COLOR_CORRECTION_AVAILABLE_ABERRATION_MODES, new int[] { 0, 1 });
        m.set(CameraCharacteristics.SYNC_MAX_LATENCY, CameraMetadata.SYNC_MAX_LATENCY_UNKNOWN);
        // the framework hands out only the keys that are named here
        CameraMetadataNative t = template(1);
        m.set(CameraCharacteristics.REQUEST_AVAILABLE_REQUEST_KEYS, tags(t));
        m.set(CameraCharacteristics.REQUEST_AVAILABLE_RESULT_KEYS, tags(result(new CaptureRequest.Builder(t, false, -1, "" + id, null).build(), 0, 0, false)));
        m.set(CameraCharacteristics.REQUEST_AVAILABLE_SESSION_KEYS, new int[0]);
        m.set(CameraCharacteristics.REQUEST_AVAILABLE_CHARACTERISTICS_KEYS, none);
        m.set(CameraCharacteristics.REQUEST_AVAILABLE_CHARACTERISTICS_KEYS, tags(m));
        return about[id] = m;
    }

    // ---- the service ----
    public int getNumberOfCameras(int type) { return 2; }
    public CameraInfo getCameraInfo(int id) { CameraInfo c = new CameraInfo(); c.info.facing = id; c.info.orientation = turned(id); c.info.canDisableShutterSound = true; return c; }
    public CameraStatus[] addListener(ICameraServiceListener l) {
        ears.add(l);
        CameraStatus[] r = new CameraStatus[2];
        synchronized (Cam.class) { for (int i = 0; i < 2; i++) { r[i] = new CameraStatus(); r[i].cameraId = "" + i; r[i].status = which == i ? ICameraServiceListener.STATUS_NOT_AVAILABLE : ICameraServiceListener.STATUS_PRESENT; r[i].unavailablePhysicalCameras = new String[0]; } }
        return r;
    }
    public void removeListener(ICameraServiceListener l) { ears.remove(l); }
    public android.hardware.camera2.utils.ConcurrentCameraIdCombination[] getConcurrentCameraIds() { return new android.hardware.camera2.utils.ConcurrentCameraIdCombination[0]; }
    public CameraMetadataNative getCameraCharacteristics(String id) { return new CameraMetadataNative(about(number(id))); }
    public boolean supportsCameraApi(String id, int version) { return true; }
    public String getLegacyParameters(int id) { return CamOld.defaults(); }
    public void setTorchMode(String id, boolean on, IBinder who) { throw new ServiceSpecificException(ERROR_ILLEGAL_ARGUMENT, "Camera " + id + " has no flash unit"); }
    public android.hardware.camera2.ICameraDeviceUser connectDevice(ICameraDeviceCallbacks to, String id, String pkg, String feature, int uid) {
        int n = number(id);
        if (!may()) throw new ServiceSpecificException(ERROR_PERMISSION_DENIED, pkg + " may not use the camera");
        Device d = Sys.implement(Device.class);
        d.id = n; d.to = to;
        own(d, n);
        return d;
    }

    /** A camera in the hands of an app. Whatever it is told comes on a thread of the app, and it answers on the main thread, where the pictures come. */
    abstract static class Device extends ICameraDeviceUser.Stub implements Eye {
        /** One picture that is to be taken: the request, the number that its sequence got, its place in there, and the number of the picture */
        private static final class Shot { final CaptureRequest r; final int id, sub; long frame; boolean last; Shot(CaptureRequest r, int id, int sub) { this.r = r; this.id = id; this.sub = sub; } }
        int id; ICameraDeviceCallbacks to;
        private final SparseArray<List<Surface>> streams = new SparseArray<>();
        private final ArrayDeque<Shot> once = new ArrayDeque<>();
        /** What goes on until something else is said: the requests in turns, the number of the sequence, where in it the next one is, and the number of the last picture of it */
        private CaptureRequest[] again; private int againId, at; private long againLast = -1;
        private int ids, made; private long frames;
        private boolean gone, sharp;

        private CaptureResultExtras extras(Shot s, int stream) { return new CaptureResultExtras(s.id, s.sub, 0, 0, s.frame, 1, stream, null, s.frame - 1, -1, -1); }
        private void check() { if (gone) throw new ServiceSpecificException(ERROR_DISCONNECTED, "The camera is closed"); }
        /** The size of the sensor that a request needs: that of the biggest thing that it fills */
        private static int[] size(CaptureRequest r) {
            int[] n = SIZES[SIZES.length - 1];
            for (Surface t : r.getTargets()) { int[] l = look(t), s = Cam.size(l[0] < 3 ? Math.max(l[1], 640) : l[1], l[0] < 3 ? Math.max(l[2], 480) : l[2]); if (s[0] > n[0]) n = s; }
            return n;
        }
        /** What is next, and the sensor is told how big it wants it. */
        private synchronized Shot next() {
            Shot s = once.peek();
            if (s == null && again != null) s = new Shot(again[at], againId, at);
            int[] n = s == null ? new int[2] : size(s.r);
            want(this, n[0], n[1]);
            return s;
        }
        /** It is taken now. */
        private synchronized Shot take(Shot s) {
            if (gone) return null;
            if (once.peek() == s) once.poll(); else if (again != null && s.id == againId) { at = (at + 1) % again.length; againLast = frames; } else return null;
            s.frame = frames++;
            s.last = once.isEmpty() && again == null;
            Integer f = s.r.get(CaptureRequest.CONTROL_AF_TRIGGER);
            if (f != null && f != CameraMetadata.CONTROL_AF_TRIGGER_IDLE) sharp = f == CameraMetadata.CONTROL_AF_TRIGGER_START;
            return s;
        }
        public void frame(int w, int h) {
            Shot s = next();
            if (s == null) return;
            // the sensor makes the next one as big as this wants it
            int[] n = size(s.r);
            if (n[0] == w && n[1] == h && (s = take(s)) != null) run(s);
        }
        /** The picture of the sensor goes to everybody whom the request names, and the app hears what became of it. */
        private void run(Shot s) {
            long now = SystemClock.elapsedRealtimeNanos();
            try {
                to.onCaptureStarted(extras(s, -1), now);
                for (Surface t : s.r.getTargets()) if (!give(s.r, t, now)) to.onDeviceError(ICameraDeviceCallbacks.ERROR_CAMERA_BUFFER, extras(s, stream(t)));
                to.onResultReceived(result(s.r, now, s.frame, sharp), extras(s, -1), new PhysicalCaptureResultInfo[0]);
                if (s.last) to.onDeviceIdle();
            } catch (RemoteException e) { }
        }
        private synchronized int stream(Surface t) { for (int i = 0; i < streams.size(); i++) if (streams.valueAt(i).contains(t)) return streams.keyAt(i); return -1; }
        private boolean give(CaptureRequest r, Surface t, long now) {
            int[] l = look(t);
            int d = Sys.display()[4];
            switch (l[0]) {
                case 0: return false;
                // a window follows the screen; a texture is as on a screen that nobody has turned, and the app does the rest
                case 1: return put(t, how(id, d), now);
                case 2: return put(t, how(id, 0), now);
                case 4: {
                    Integer turn = r.get(CaptureRequest.JPEG_ORIENTATION); Byte q = r.get(CaptureRequest.JPEG_QUALITY);
                    Bitmap b = picture(l[1], l[2], turn == null ? 0 : turn / 90 & 3);
                    if (b == null) return false;
                    java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
                    b.compress(Bitmap.CompressFormat.JPEG, q == null ? 90 : q, o);
                    b.recycle();
                    return blob(t, o.toByteArray(), now);
                }
                default: return put(t, 0, now);
            }
        }
        public void lost(boolean taken) {
            synchronized (this) { if (gone) return; gone = true; once.clear(); again = null; }
            try { to.onDeviceError(taken ? ICameraDeviceCallbacks.ERROR_CAMERA_DISCONNECTED : ICameraDeviceCallbacks.ERROR_CAMERA_DISABLED, new CaptureResultExtras(-1, 0, 0, 0, -1, 0, -1, null, frames - 1, -1, -1)); } catch (RemoteException e) { }
        }

        public void disconnect() { synchronized (this) { gone = true; once.clear(); again = null; streams.clear(); } drop(this); }
        public SubmitInfo submitRequest(CaptureRequest r, boolean streaming) { return submitRequestList(new CaptureRequest[] { r }, streaming); }
        public SubmitInfo submitRequestList(CaptureRequest[] l, boolean streaming) {
            SubmitInfo r;
            synchronized (this) {
                check();
                int n = ++ids;
                if (streaming) { r = new SubmitInfo(n, again == null ? -1 : againLast); again = l; againId = n; at = 0; againLast = -1; }
                else { for (int i = 0; i < l.length; i++) once.add(new Shot(l[i], n, i)); r = new SubmitInfo(n, frames + once.size() - 1); }
            }
            next();
            return r;
        }
        public long cancelRequest(int n) {
            long last;
            synchronized (this) { check(); if (again == null || againId != n) throw new ServiceSpecificException(ERROR_ILLEGAL_ARGUMENT, "No such request"); last = againLast; again = null; }
            rest();
            return last;
        }
        public long flush() {
            long last; ArrayList<Shot> l;
            synchronized (this) { check(); last = again == null ? -1 : againLast; again = null; l = new ArrayList<>(once); once.clear(); for (Shot s : l) s.frame = frames++; }
            later(() -> { for (Shot s : l) try { to.onDeviceError(ICameraDeviceCallbacks.ERROR_CAMERA_REQUEST, extras(s, -1)); } catch (RemoteException e) { } });
            rest();
            return last;
        }
        /** Nothing may be left to do: then the sensor rests, and the app hears that the camera does. */
        private void rest() { if (next() == null) later(() -> { boolean idle; synchronized (this) { idle = !gone && once.isEmpty() && again == null; } if (idle) try { to.onDeviceIdle(); } catch (RemoteException e) { } }); }
        /** What is still to be taken is taken now, of the last picture that there was: the main thread may be the one that waits. */
        public void waitUntilIdle() { for (;;) { Shot s; synchronized (this) { check(); s = once.peek(); if (s == null || (s = take(s)) == null) return; s.last = false; } run(s); } }
        public void beginConfigure() { check(); }
        public int[] endConfigure(int mode, CameraMetadataNative with) { check(); return new int[0]; }
        public boolean isSessionConfigurationSupported(android.hardware.camera2.params.SessionConfiguration c) { return true; }
        public synchronized int createStream(OutputConfiguration c) { check(); streams.put(++made, new ArrayList<>(c.getSurfaces())); return made; }
        public synchronized void deleteStream(int n) { streams.remove(n); }
        public synchronized void updateOutputConfiguration(int n, OutputConfiguration c) { streams.put(n, new ArrayList<>(c.getSurfaces())); }
        public void finalizeOutputConfigurations(int n, OutputConfiguration c) { updateOutputConfiguration(n, c); }
        public CameraMetadataNative createDefaultRequest(int kind) { if (kind < 1 || kind > 4) throw new ServiceSpecificException(ERROR_ILLEGAL_ARGUMENT, "No template " + kind); return template(kind); }
        public CameraMetadataNative getCameraInfo() { return new CameraMetadataNative(about(id)); }
        public void prepare(int n) { later(() -> { try { to.onPrepared(n); } catch (RemoteException e) { } }); }
        public void prepare2(int max, int n) { prepare(n); }
    }
}
