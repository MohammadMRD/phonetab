package tinydroid;

import android.hardware.Camera;
import android.media.*;
import android.os.*;
import android.util.Log;
import android.view.Surface;
import java.io.*;
import java.nio.ByteBuffer;
import java.util.ArrayList;

/**
 * MediaRecorder and CamcorderProfile. Their native methods end up here, in static methods of the same name. Sound comes from an AudioRecord like that of any app and becomes AAC
 * in the runtime (core/src/aacenc.rs), whatever the app has asked for; pictures come out of a surface and become H.264 in the browser, which has an encoder for that
 * (web/www/device.js). Muxer makes a file of both. What an app asks for as AMR is AAC as well: everybody plays that.
 */
final class Recorder {
    private static final int ERROR = 1, INFO = 2;
    private static final int THREE_GPP = 1, MP4 = 2, AMR_NB = 3, AMR_WB = 4, ADTS = 6;
    private static final java.util.WeakHashMap<MediaRecorder, Recorder> all = new java.util.WeakHashMap<>();
    private static synchronized Recorder of(MediaRecorder m) { Recorder r = all.get(m); if (r == null) throw new IllegalStateException("MediaRecorder is released"); return r; }

    // ---- the encoders: core/src/fw/film.rs ----
    static native long aac(int rate, int channels, int bits);
    /** What became of these numbers: units, each behind its length in two bytes. `n` < 0: that was all, and what is left comes out. */
    static native byte[] sound(long h, short[] d, int n);
    static native byte[] config(long h);
    static native byte[] adts(long h, int n);
    static native void close(long h);
    /** Pictures of this size become H.264 from now on. False: this browser cannot do that. One film at a time */
    static native boolean film(int w, int h, int bits, int fps);
    /** One more picture, four bytes a point; false: the encoder is behind, and this one is left out */
    static native boolean picture(ByteBuffer px, int stride, int w, int h, long us);
    /** The next finished picture, or null: `how` says whether there is none yet (0), will be none any more (-1) or it went wrong (-2), or else that it is there (1), its time, and whether it needs no other (1) */
    static native byte[] coded(long[] how);
    /** No more pictures. `now`: nobody wants those that are not finished, either */
    static native void cut(boolean now);
    /** Is there an encoder for pictures at all? */
    static native boolean able();
    /** A picture as cameras have it: brightness, then the two colours, one after the other or in turns (`half`) */
    static native boolean planes(ByteBuffer b, boolean half, int w, int h, long us);
    /** The next picture shall need no other. */
    static native void whole();
    /** So big are the pictures of this surface from now on. */
    static native void size(Surface s, int w, int h);

    private final Object ref;
    private int from = -1, films = -1, format = 0, w = 640, h = 480, fps = 30, bits, rate, channels = 1, voice, turn; private int[] where;
    private long most, longest;
    private ParcelFileDescriptor to; private Camera camera;
    private ImageReader eye; private Surface own; private HandlerThread hands;
    private AudioRecord ear; private Thread hears, writes; private int loud;
    private boolean ready, on, still, full; private volatile boolean end; private RuntimeException bad;
    private long began, rested, since;
    private long coder, mux = -1; private int soundTrack = -1, filmTrack = -1; private FileOutputStream raw; private long size; private boolean known, some;
    private Recorder(Object ref) { this.ref = ref; }
    private boolean plain() { return format == ADTS || format == AMR_NB || format == AMR_WB; }

    private void tell(int kind, int what, int extra) {
        try { java.lang.reflect.Method m = MediaRecorder.class.getDeclaredMethod("postEventFromNative", Object.class, int.class, int.class, int.class, Object.class); m.setAccessible(true); m.invoke(null, ref, kind, what, extra, null); } catch (ReflectiveOperationException e) { Log.w("tinydroid", "recorder: " + e); }
    }
    /** Microseconds of the film so far, without the pauses */
    private long now() { return Math.max(0, (SystemClock.elapsedRealtimeNanos() - began - rested) / 1000); }

    private synchronized void prepare() throws IOException {
        if (ready || on) throw new IllegalStateException("prepare called in an invalid state");
        if (to == null) throw new IOException("prepare failed: no file");
        if (from < 0 && films < 0) throw new IllegalStateException("prepare called in an invalid state: neither sound nor pictures");
        if (format != 0 && format != THREE_GPP && format != MP4 && !plain() || plain() && films >= 0) throw new IOException("prepare failed: no such format");
        if (from >= 0) {
            // the speeds of AAC; for speech on the telephone apps ask for 8000, and get it
            int[] can = { 8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000 }; int r = 48000;
            for (int c : can) if (c >= (rate > 0 ? rate : 44100)) { r = c; break; }
            rate = r; channels = channels > 1 ? 2 : 1;
            coder = aac(rate, channels, Math.min(Math.max(voice, 16000 * channels), 320000));
            if (coder == 0) throw new IOException("prepare failed: sound");
        }
        if (films >= 0) {
            w &= ~1; h &= ~1;
            if (!film(w, h, bits > 0 ? bits : w * h * 4, fps)) throw new IOException("prepare failed: this browser has no encoder for H.264");
            hands = new HandlerThread("Recorder"); hands.start();
            eye = ImageReader.newInstance(w, h, android.graphics.PixelFormat.RGBA_8888, 3);
            eye.setOnImageAvailableListener(this::seen, new Handler(hands.getLooper()));
            own = eye.getSurface();
        }
        ready = true;
    }
    /** The surface has got a picture. */
    private void seen(ImageReader r) {
        for (Image i; (i = r.acquireNextImage()) != null; i.close()) {
            synchronized (this) { if (!on || still || full) continue; }
            Image.Plane p = i.getPlanes()[0];
            picture(p.getBuffer(), p.getRowStride(), w, h, now());
        }
    }
    private synchronized void start() {
        if (!ready || on) throw new IllegalStateException("start called in an invalid state");
        try {
            if (plain()) raw = new FileOutputStream(to.getFileDescriptor());
            else {
                mux = Muxer.nativeSetup(to.getFileDescriptor(), format == THREE_GPP ? 2 : 0);
                if (films >= 0) { filmTrack = Muxer.nativeAddTrack(mux, new String[] { MediaFormat.KEY_MIME, MediaFormat.KEY_WIDTH, MediaFormat.KEY_HEIGHT }, new Object[] { MediaFormat.MIMETYPE_VIDEO_AVC, w, h }); Muxer.nativeSetOrientationHint(mux, turn); }
                if (from >= 0) soundTrack = Muxer.nativeAddTrack(mux, new String[] { MediaFormat.KEY_MIME, MediaFormat.KEY_SAMPLE_RATE, MediaFormat.KEY_CHANNEL_COUNT, MediaFormat.KEY_BIT_RATE, "csd-0" }, new Object[] { MediaFormat.MIMETYPE_AUDIO_AAC, rate, channels, voice, ByteBuffer.wrap(config(coder)) });
                if (where != null) Muxer.nativeSetLocation(mux, where[0], where[1]);
                Muxer.nativeStart(mux);
            }
            if (from >= 0) {
                int c = channels == 2 ? AudioFormat.CHANNEL_IN_STEREO : AudioFormat.CHANNEL_IN_MONO;
                ear = new AudioRecord(from, rate, c, AudioFormat.ENCODING_PCM_16BIT, Math.max(AudioRecord.getMinBufferSize(rate, c, AudioFormat.ENCODING_PCM_16BIT), rate * channels));
                ear.startRecording();
            }
        } catch (IOException | RuntimeException e) { Log.w("tinydroid", "recorder", e); free(); throw new RuntimeException("start failed: " + e.getMessage()); }
        began = SystemClock.elapsedRealtimeNanos(); rested = 0; on = true;
        if (ear != null) { hears = new Thread(this::hear, "Recorder sound"); hears.start(); }
        if (films >= 0) { writes = new Thread(this::write, "Recorder film"); writes.start(); }
        if (camera != null) CamOld.record(camera, own);
    }
    private void hear() {
        short[] d = new short[1024 * channels]; long[] units = { 0, -1 };
        while (!end) {
            int n = ear.read(d, 0, d.length);
            if (n <= 0) break;
            // a microphone needs a moment before it says anything: the first sound belongs where it was heard, or the pictures would not fit to it
            if (units[1] < 0) units[1] = Math.max(0, now() - n / channels * 1000000L / rate);
            synchronized (this) { if (still || full) continue; for (int i = 0; i < n; i++) loud = Math.max(loud, Math.abs((int) d[i])); }
            units(sound(coder, d, n), units);
        }
        units(sound(coder, d, -1), units);
    }
    private void units(byte[] b, long[] count) {
        for (int i = 0; i + 2 <= b.length;) {
            int n = (b[i] & 255) << 8 | b[i + 1] & 255; i += 2;
            add(soundTrack, java.util.Arrays.copyOfRange(b, i, i + n), Math.max(0, count[1]) + count[0]++ * 1024 * 1000000 / rate, true);
            i += n;
        }
    }
    private void write() {
        long[] how = new long[3];
        for (;;) {
            byte[] b = coded(how);
            if (b != null) { split(b, how[1], how[2] != 0); continue; }
            if (how[0] == -2) { synchronized (this) { if (bad == null) bad = new RuntimeException("the encoder has failed"); } if (!end) tell(ERROR, MediaRecorder.MEDIA_RECORDER_ERROR_UNKNOWN, 0); }
            if (how[0] < 0) return;
            SystemClock.sleep(end ? 4 : 15);
        }
    }
    /** The encoder puts what describes the film, in two parts, before every picture that needs no other: those, and the picture, each with start codes. */
    static byte[][] parts(byte[] b) {
        ByteArrayOutputStream size = new ByteArrayOutputStream(), more = new ByteArrayOutputStream(), rest = new ByteArrayOutputStream();
        for (int i = 0, from = -1; i <= b.length; i++) {
            boolean code = i + 2 < b.length && b[i] == 0 && b[i + 1] == 0 && b[i + 2] == 1;
            if (!code && i < b.length) continue;
            if (from >= 0) { int kind = b[from] & 31, n = i; while (n > from && b[n - 1] == 0) n--; ByteArrayOutputStream o = kind == 7 ? size : kind == 8 ? more : kind == 9 ? null : rest; if (o != null) { o.write(new byte[] { 0, 0, 0, 1 }, 0, 4); o.write(b, from, n - from); } }
            from = i + 3; i += 2;
        }
        return new byte[][] { size.toByteArray(), more.toByteArray(), rest.toByteArray() };
    }
    /** The two that describe it, as one */
    static byte[] both(byte[][] p) { byte[] b = java.util.Arrays.copyOf(p[0], p[0].length + p[1].length); System.arraycopy(p[1], 0, b, p[0].length, p[1].length); return b; }
    /** In a file that stands once, at the front. */
    private void split(byte[] b, long us, boolean key) {
        byte[][] p = parts(b);
        synchronized (this) { if (!known && p[0].length > 0) { known = true; byte[] about = both(p); Muxer.nativeWriteSampleData(mux, filmTrack, ByteBuffer.wrap(about), 0, about.length, 0, MediaCodec.BUFFER_FLAG_CODEC_CONFIG); } }
        if (p[2].length > 0) add(filmTrack, p[2], us, key);
    }
    private void add(int track, byte[] b, long us, boolean key) {
        int over = 0;
        synchronized (this) {
            if (full || bad != null) return;
            try {
                if (raw != null) { raw.write(adts(coder, b.length)); raw.write(b); size += 7; } else Muxer.nativeWriteSampleData(mux, track, ByteBuffer.wrap(b), 0, b.length, us, key ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0);
                size += b.length; some = true;
            } catch (IOException | RuntimeException e) { bad = new RuntimeException("cannot write: " + e.getMessage()); }
            // with room for the tables at the end
            if (longest > 0 && us >= longest * 1000) over = MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED; else if (most > 0 && size * 102 / 100 + 4096 >= most) over = MediaRecorder.MEDIA_RECORDER_INFO_MAX_FILESIZE_REACHED;
            full = over != 0;
        }
        if (over != 0) tell(INFO, over, 0);
    }
    private void stop() {
        synchronized (this) { if (!on) throw new IllegalStateException("stop called in an invalid state"); on = false; end = true; }
        if (camera != null) CamOld.record(camera, null);
        if (films >= 0) cut(false);
        if (ear != null) try { ear.stop(); } catch (IllegalStateException e) { }
        // (without the lock: both want it for what they still have)
        try { if (hears != null) hears.join(3000); if (writes != null) writes.join(5000); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        synchronized (this) {
            RuntimeException b = bad;
            if (b == null && (!some || films >= 0 && !known)) b = new RuntimeException("stop failed: nothing was recorded");
            if (b == null && mux >= 0) try { Muxer.nativeStop(mux); } catch (RuntimeException e) { b = new RuntimeException("stop failed: " + e.getMessage()); }
            free(); reset();
            if (b != null) throw b;
        }
    }
    private synchronized void free() {
        boolean was = ready; ready = on = false; end = true;
        if (camera != null && was) CamOld.record(camera, null);
        if (ear != null) { ear.release(); ear = null; }
        if (hears != null && hears.isAlive() || writes != null && writes.isAlive()) { full = true; if (films >= 0) cut(true); Thread a = hears, b = writes; long c = coder, m = mux; new Thread(() -> { try { if (a != null) a.join(); if (b != null) b.join(); } catch (InterruptedException e) { } if (c != 0) close(c); if (m >= 0) Muxer.nativeRelease(m); }).start(); }
        else { if (was && films >= 0) cut(true); if (coder != 0) close(coder); if (mux >= 0) Muxer.nativeRelease(mux); }
        coder = 0; mux = -1; hears = writes = null; raw = null;
        if (eye != null) { eye.close(); eye = null; hands.quitSafely(); hands = null; }
        own = null;
        if (to != null) { try { to.close(); } catch (IOException e) { } to = null; }
    }
    /** As it was in the beginning */
    private synchronized void reset() { from = films = -1; format = 0; w = 640; h = 480; fps = 30; bits = rate = voice = turn = loud = 0; channels = 1; where = null; most = longest = size = 0; camera = null; still = full = end = known = some = false; bad = null; }

    // ---- MediaRecorder ----
    static void native_init() { }
    static void native_setup(MediaRecorder m, Object ref, String name, String op) { synchronized (Recorder.class) { all.put(m, new Recorder(ref)); } }
    static void native_finalize(MediaRecorder m) { release(m); }
    static void release(MediaRecorder m) { Recorder r; synchronized (Recorder.class) { r = all.remove(m); } if (r != null) r.free(); }
    static void native_reset(MediaRecorder m) { Recorder r = of(m); r.free(); r.reset(); }
    static void setAudioSource(MediaRecorder m, int s) {
        if (!Pm.granted.contains(android.Manifest.permission.RECORD_AUDIO)) throw new RuntimeException("setAudioSource failed.");
        of(m).from = s;
    }
    static void setVideoSource(MediaRecorder m, int s) { of(m).films = s; }
    static void setOutputFormat(MediaRecorder m, int f) { of(m).format = f; }
    static void setAudioEncoder(MediaRecorder m, int e) { Recorder r = of(m); if (r.rate == 0 && (e == MediaRecorder.AudioEncoder.AMR_NB || e == MediaRecorder.AudioEncoder.AMR_WB)) r.rate = 16000; }
    static void setVideoEncoder(MediaRecorder m, int e) { }
    static void setVideoSize(MediaRecorder m, int w, int h) { Recorder r = of(m); if (w < 16 || h < 16 || w > 1920 || h > 1920) throw new RuntimeException("setVideoSize failed."); r.w = w; r.h = h; }
    static void setVideoFrameRate(MediaRecorder m, int n) { of(m).fps = Math.max(1, Math.min(n, 60)); }
    static void setMaxDuration(MediaRecorder m, int ms) { of(m).longest = ms; }
    static void setMaxFileSize(MediaRecorder m, long n) { of(m).most = n; }
    static void setCamera(MediaRecorder m, Camera c) { of(m).camera = c; }
    static void setParameter(MediaRecorder m, String s) {
        Recorder r = of(m); int i = s.indexOf('=');
        long v; try { v = Long.parseLong(s.substring(i + 1).trim()); } catch (NumberFormatException e) { return; }
        switch (s.substring(0, Math.max(i, 0))) {
            case "audio-param-sampling-rate": r.rate = (int) v; break;
            case "audio-param-number-of-channels": r.channels = (int) v; break;
            case "audio-param-encoding-bitrate": r.voice = (int) v; break;
            case "video-param-encoding-bitrate": r.bits = (int) v; break;
            case "video-param-rotation-angle-degrees": r.turn = (int) v; break;
            case "param-geotag-latitude": r.where = new int[] { (int) v, r.where == null ? 0 : r.where[1] }; break;
            case "param-geotag-longitude": r.where = new int[] { r.where == null ? 0 : r.where[0], (int) v }; break;
        }
    }
    static void _setOutputFile(MediaRecorder m, FileDescriptor f) throws IOException { Recorder r = of(m); if (r.to != null) r.to.close(); r.to = ParcelFileDescriptor.dup(f); }
    static void _setNextOutputFile(MediaRecorder m, FileDescriptor f) throws IOException { throw new IOException("only one file"); }
    static void _prepare(MediaRecorder m) throws IOException { of(m).prepare(); }
    static Surface getSurface(MediaRecorder m) { Recorder r = of(m); if (r.own == null || r.films != MediaRecorder.VideoSource.SURFACE) throw new IllegalStateException("failed to get surface"); return r.own; }
    static void start(MediaRecorder m) { of(m).start(); }
    static void stop(MediaRecorder m) { of(m).stop(); }
    static void pause(MediaRecorder m) { Recorder r = of(m); synchronized (r) { if (!r.on) throw new IllegalStateException("pause failed."); if (!r.still) { r.still = true; r.since = SystemClock.elapsedRealtimeNanos(); } } }
    static void resume(MediaRecorder m) { Recorder r = of(m); synchronized (r) { if (!r.on) throw new IllegalStateException("resume failed."); if (r.still) { r.still = false; r.rested += SystemClock.elapsedRealtimeNanos() - r.since; } } }
    static int getMaxAmplitude(MediaRecorder m) { Recorder r = of(m); synchronized (r) { int l = Math.min(r.loud, 32767); r.loud = 0; return l; } }

    // ---- CamcorderProfile ----
    /** Its number, the size of its pictures, bits a second. The best one is not the biggest, which is too much for some computers. */
    private static final int[][] PROFILES = { { 0, 320, 240, 600000 }, { 1, 1280, 720, 6000000 }, { 4, 640, 480, 2500000 }, { 5, 1280, 720, 6000000 }, { 6, 1920, 1080, 12000000 }, { 7, 320, 240, 600000 } };
    private static int[] profile(int q) { for (int[] p : PROFILES) if (p[0] == q) return p; return null; }
    static boolean native_has_camcorder_profile(int camera, int q) { return Cam.there() && camera >= 0 && camera < 2 && profile(q) != null; }
    static CamcorderProfile native_get_camcorder_profile(int camera, int q) {
        int[] p = profile(q);
        if (p == null || !Cam.there()) throw new RuntimeException("Error retrieving camcorder profile params");
        try {
            java.lang.reflect.Constructor<CamcorderProfile> c = CamcorderProfile.class.getDeclaredConstructor(int.class, int.class, int.class, int.class, int.class, int.class, int.class, int.class, int.class, int.class, int.class, int.class);
            c.setAccessible(true);
            return c.newInstance(60, q, MP4, MediaRecorder.VideoEncoder.H264, p[3], 30, p[1], p[2], MediaRecorder.AudioEncoder.AAC, 128000, 48000, 1);
        } catch (ReflectiveOperationException e) { throw new IllegalStateException(e); }
    }
}
