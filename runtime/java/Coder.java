package tinydroid;

import android.media.*;
import android.os.*;
import android.util.Log;
import android.view.Surface;
import java.nio.ByteBuffer;
import java.util.*;

/**
 * MediaCodec the other way round: samples become AAC, in the runtime, and pictures H.264, in the browser. Both encoders are those of MediaRecorder (Recorder). Codec hands every call for
 * one of these on to here. Pictures come out of a surface or as bytes in input buffers; what comes out are packets, with what describes them in front, as on a phone.
 */
final class Coder implements Runnable {
    static final String[] NAMES = { "OMX.tinydroid.aac.encoder", "OMX.tinydroid.avc.encoder" }, MIMES = { MediaFormat.MIMETYPE_AUDIO_AAC, MediaFormat.MIMETYPE_VIDEO_AVC };
    private static final int CONFIG = MediaCodec.BUFFER_FLAG_CODEC_CONFIG, END = MediaCodec.BUFFER_FLAG_END_OF_STREAM;
    private static final int PLANAR = 19, HALF = 21, FLEXIBLE = 0x7f420888;
    /** Does the host have an encoder for pictures? */
    static final boolean FILMS = Recorder.able();
    static int count() { return FILMS ? 2 : 1; }
    static int find(String[] in, String s) { for (int i = 0; i < count(); i++) if (in[i].equalsIgnoreCase(s)) return i; return -1; }
    private static final WeakHashMap<MediaCodec, Coder> all = new WeakHashMap<>();
    static Coder of(MediaCodec c) { synchronized (all) { return all.get(c); } }
    static void add(MediaCodec c, int kind) { synchronized (all) { all.put(c, new Coder(c, kind)); } }

    private static final class In { int i, off, size, flags; long time; }
    private static final class Out { ByteBuffer b; int flags; long time; boolean format; }
    private final java.lang.ref.WeakReference<MediaCodec> me; final int kind;
    boolean calls;
    private Map<String, Object> format = new HashMap<>(), out;
    private ImageReader eye; private Surface given; private HandlerThread hands;
    private final ByteBuffer[] in = new ByteBuffer[4]; private final boolean[] mine = new boolean[4];
    private final ArrayDeque<Integer> spare = new ArrayDeque<>(); private final ArrayDeque<In> todo = new ArrayDeque<>();
    private final ArrayDeque<Out> ready = new ArrayDeque<>(); private final Out[] held = new Out[32];
    private int run, runs; private Thread thread; private boolean set, still, over; private long shift;
    private long ear;
    private Coder(MediaCodec c, int kind) { me = new java.lang.ref.WeakReference<>(c); this.kind = kind; }
    private boolean film() { return kind == 1; }
    private int num(String k, int d) { Object o = format.get(k); return o instanceof Number ? ((Number) o).intValue() : d; }
    private int w() { return num(MediaFormat.KEY_WIDTH, 0); }
    private int h() { return num(MediaFormat.KEY_HEIGHT, 0); }
    private int rate() { return num(MediaFormat.KEY_SAMPLE_RATE, 44100); }
    private int channels() { return num(MediaFormat.KEY_CHANNEL_COUNT, 1); }
    private boolean surface() { return num(MediaFormat.KEY_COLOR_FORMAT, 0) == MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface; }

    void configure(String[] k, Object[] v, int flags) {
        if ((flags & MediaCodec.CONFIGURE_FLAG_ENCODE) == 0) throw new IllegalArgumentException("this codec cannot decode");
        end();
        format = new HashMap<>(); out = null; set = true;
        for (int i = 0; i < k.length; i++) format.put(k[i], v[i]);
        if (film()) {
            int c = num(MediaFormat.KEY_COLOR_FORMAT, 0);
            if (w() < 16 || h() < 16 || w() > 1920 || h() > 1920 || (w() | h()) % 2 != 0 || !surface() && c != PLANAR && c != HALF && c != FLEXIBLE) { set = false; throw new IllegalArgumentException("no such pictures: " + format); }
        } else if (channels() < 1 || channels() > 2 || Arrays.binarySearch(new int[] { 8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000, 64000, 88200, 96000 }, rate()) < 0) { set = false; throw new IllegalArgumentException("no such sound: " + format); }
    }

    // ---- the surface that pictures come out of ----
    /** Those that an app makes before there is an encoder, and gives to one after the other */
    private static final WeakHashMap<Surface, ImageReader> kept = new WeakHashMap<>();
    static Surface keep() {
        try {
            java.lang.reflect.Constructor<?> k = Class.forName("android.media.MediaCodec$PersistentSurface").getDeclaredConstructor(); k.setAccessible(true);
            Surface s = (Surface) k.newInstance();
            ImageReader r = ImageReader.newInstance(16, 16, android.graphics.PixelFormat.RGBA_8888, 4);
            s.transferFrom(r.getSurface());
            synchronized (kept) { kept.put(s, r); }
            return s;
        } catch (ReflectiveOperationException e) { throw new RuntimeException(e); }
    }
    static void forget(Surface s) { ImageReader r; synchronized (kept) { r = kept.remove(s); } if (r != null) r.close(); }
    void take(Surface s) {
        ImageReader r; synchronized (kept) { r = kept.get(s); }
        if (r == null) throw new IllegalArgumentException("not a PersistentSurface");
        if (!set || !film() || !surface()) throw new IllegalStateException("no surface is wanted now");
        // only now it is known how big the pictures are
        Recorder.size(s, w(), h());
        given = s; eye = r;
    }
    Surface create() {
        if (!set || !film() || !surface()) throw new IllegalStateException("no surface is wanted now");
        eye = ImageReader.newInstance(w(), h(), android.graphics.PixelFormat.RGBA_8888, 4); given = null;
        return eye.getSurface();
    }
    private void seen(ImageReader r) {
        for (Image i; (i = r.acquireNextImage()) != null; i.close()) {
            boolean no; synchronized (this) { no = run == 0 || still || over; }
            if (no || i.getWidth() != w() || i.getHeight() != h()) continue;
            Image.Plane p = i.getPlanes()[0];
            Recorder.picture(p.getBuffer(), p.getRowStride(), w(), h(), i.getTimestamp() / 1000 + shift);
        }
    }

    // ---- its life ----
    synchronized void start() {
        if (!set) throw new IllegalStateException("start: not configured");
        if (run != 0) return;
        if (film()) {
            if (surface() && eye == null) throw new IllegalStateException("start: there is no surface");
            if (!Recorder.film(w(), h(), num(MediaFormat.KEY_BIT_RATE, w() * h() * 4), Math.max(1, num(MediaFormat.KEY_FRAME_RATE, 30)))) throw new IllegalStateException("start failed");
        } else { ear = Recorder.aac(rate(), channels(), num(MediaFormat.KEY_BIT_RATE, 64000 * channels())); if (ear == 0) throw new IllegalStateException("start failed"); }
        int each = film() ? w() * h() * 3 / 2 : Math.max(num(MediaFormat.KEY_MAX_INPUT_SIZE, 0), 4096 * channels());
        if (in[0] == null || in[0].capacity() != each) for (int i = 0; i < in.length && !(film() && surface()); i++) in[i] = ByteBuffer.allocateDirect(each);
        over = still = false; shift = 0; out = null;
        run = ++runs;
        Arrays.fill(mine, false);
        if (!film() || !surface()) for (int i = 0; i < in.length; i++) free(i);
        if (film() && surface()) { hands = new HandlerThread("Coder"); hands.start(); eye.setOnImageAvailableListener(this::seen, new Handler(hands.getLooper())); }
        thread = new Thread(this, "encoder"); thread.setDaemon(true); thread.start();
    }
    /** Nothing runs any more, and all buffers are ours again. */
    void end() {
        Thread t; long e; HandlerThread n;
        synchronized (this) { if (run == 0) return; run = 0; notifyAll(); t = thread; e = ear; ear = 0; n = hands; hands = null; if (eye != null) eye.setOnImageAvailableListener(null, null); }
        if (n != null) n.quitSafely();
        boolean hit = false;
        while (t.isAlive() && t != Thread.currentThread()) try { t.join(); } catch (InterruptedException x) { hit = true; }
        if (hit) Thread.currentThread().interrupt();
        if (film()) Recorder.cut(true); else Recorder.close(e);
        synchronized (this) { spare.clear(); todo.clear(); ready.clear(); Arrays.fill(held, null); }
    }
    void stop() { end(); set = false; if (given == null && eye != null) eye.close(); eye = null; given = null; }
    void flush() { boolean on; synchronized (this) { on = run != 0; } end(); if (on) start(); }
    void release(MediaCodec c) { stop(); synchronized (all) { all.remove(c); } }
    /** No more pictures come out of the surface. */
    void last() {
        HandlerThread n = hands;
        if (n == null || !film() || !surface()) throw new IllegalStateException("there is no surface");
        // after those that are there already
        new Handler(n.getLooper()).post(() -> { synchronized (this) { if (run == 0 || over) return; over = true; } Recorder.cut(false); });
    }
    void set(String[] k, Object[] v) {
        for (int i = 0; i < k.length; i++) switch (k[i]) {
            case MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME: if (film()) Recorder.whole(); break;
            case MediaCodec.PARAMETER_KEY_SUSPEND: synchronized (this) { still = ((Number) v[i]).intValue() != 0; } break;
            case MediaCodec.PARAMETER_KEY_OFFSET_TIME: synchronized (this) { shift = ((Number) v[i]).longValue(); } break;
        }
    }

    // ---- the work ----
    public void run() {
        int id; synchronized (this) { id = run; }
        try { if (film()) films(id); else sounds(id); } catch (RuntimeException e) { Log.e("Codec", "encoder", e); fail(); }
    }
    private void fail() {
        if (!calls) return;
        try { java.lang.reflect.Constructor<MediaCodec.CodecException> k = MediaCodec.CodecException.class.getDeclaredConstructor(int.class, int.class, String.class); k.setAccessible(true); Codec.tell(me.get(), 3, 0, k.newInstance(-1, 0, "the encoder has failed")); } catch (ReflectiveOperationException e) { Log.w("Codec", "" + e); }
    }
    private synchronized In next(int id, long ms) { if (run == id && todo.isEmpty() && ms > 0) try { wait(ms); } catch (InterruptedException e) { } return run == id ? todo.poll() : null; }
    private void sounds(int id) {
        int ch = channels(), rate = rate(), kind = num(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT);
        byte[] about = Recorder.config(ear);
        Map<String, Object> f = new HashMap<>();
        f.put(MediaFormat.KEY_MIME, MIMES[0]); f.put(MediaFormat.KEY_SAMPLE_RATE, rate); f.put(MediaFormat.KEY_CHANNEL_COUNT, ch); f.put(MediaFormat.KEY_BIT_RATE, num(MediaFormat.KEY_BIT_RATE, 64000 * ch)); f.put(MediaFormat.KEY_AAC_PROFILE, 2); f.put(MediaFormat.KEY_MAX_INPUT_SIZE, 1536); f.put("csd-0", ByteBuffer.wrap(about));
        boolean said = false; long all = 0, at = 0, from = 0, units = 0, before = -1;
        while (true) {
            In i = next(id, 1000);
            synchronized (this) { if (run != id) return; }
            if (i == null) continue;
            if (!said) { said = true; tell(id, f); put(id, about, CONFIG, 0); }
            ByteBuffer b = in[i.i].duplicate().order(java.nio.ByteOrder.nativeOrder()); b.clear(); b.position(i.off); b.limit(i.off + i.size);
            short[] d;
            if (kind == AudioFormat.ENCODING_PCM_FLOAT) { d = new short[i.size / 4]; for (int k = 0; k < d.length; k++) d[k] = (short) Math.max(-32768, Math.min(32767, Math.round(b.getFloat() * 32768))); } else { d = new short[i.size / 2]; b.asShortBuffer().get(d); }
            // a packet begins where its first sample is: so many after the first one of this buffer, or before it
            if (i.size > 0) { at = i.time; from = all; all += d.length / ch; }
            boolean last = (i.flags & END) != 0;
            for (byte[] u : last ? new byte[][] { Recorder.sound(ear, d, d.length), Recorder.sound(ear, d, -1) } : new byte[][] { Recorder.sound(ear, d, d.length) }) for (int k = 0; k + 2 <= u.length;) {
                int n = (u[k] & 255) << 8 | u[k + 1] & 255; k += 2;
                before = Math.max(before + 1, at + (units++ * 1024 - from) * 1000000 / rate + shift);
                put(id, Arrays.copyOfRange(u, k, k + n), MediaCodec.BUFFER_FLAG_KEY_FRAME, before);
                k += n;
            }
            synchronized (this) { if (run != id) return; free(i.i); }
            if (last) put(id, new byte[0], END, Math.max(before, i.time));
        }
    }
    private void films(int id) {
        long[] how = new long[3]; boolean said = false, bytes = !surface(), half = num(MediaFormat.KEY_COLOR_FORMAT, 0) == HALF; long end = 0; In i = null;
        while (true) {
            if (i == null && bytes) i = next(id, 0);
            synchronized (this) { if (run != id) return; }
            boolean did = false;
            if (i != null) {
                // the encoder takes a few at a time: this one waits until there is room
                if (i.size == 0 || still || Recorder.planes(in[i.i], half, w(), h(), i.time + shift)) {
                    did = true; end = i.time;
                    if ((i.flags & END) != 0) { bytes = false; Recorder.cut(false); }
                    synchronized (this) { if (run != id) return; free(i.i); }
                    i = null;
                }
            }
            byte[] b = Recorder.coded(how);
            if (b != null) {
                byte[][] p = Recorder.parts(b);
                if (!said && p[0].length > 0) {
                    said = true;
                    Map<String, Object> f = new HashMap<>();
                    f.put(MediaFormat.KEY_MIME, MIMES[1]); f.put(MediaFormat.KEY_WIDTH, w()); f.put(MediaFormat.KEY_HEIGHT, h()); f.put(MediaFormat.KEY_BIT_RATE, num(MediaFormat.KEY_BIT_RATE, w() * h() * 4)); f.put(MediaFormat.KEY_FRAME_RATE, num(MediaFormat.KEY_FRAME_RATE, 30));
                    f.put("csd-0", ByteBuffer.wrap(p[0])); f.put("csd-1", ByteBuffer.wrap(p[1]));
                    tell(id, f);
                    put(id, Recorder.both(p), CONFIG, 0);
                }
                end = how[1];
                if (p[2].length > 0) put(id, p[2], how[2] != 0 ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0, how[1]);
                continue;
            }
            if (how[0] == -2) { fail(); return; }
            if (how[0] < 0) { put(id, new byte[0], END, end); return; }
            if (!did) synchronized (this) { if (run == id && (i != null || todo.isEmpty())) try { wait(i != null ? 4 : 10); } catch (InterruptedException e) { return; } }
        }
    }
    private synchronized void tell(int id, Map<String, Object> f) { if (run != id) return; out = f; if (calls) Codec.tell(me.get(), 4, 0, new HashMap<>(f)); else { Out o = new Out(); o.format = true; ready.add(o); notifyAll(); } }
    private synchronized void put(int id, byte[] b, int flags, long time) {
        if (run != id) return;
        Out o = new Out(); o.b = ByteBuffer.allocateDirect(Math.max(b.length, 1)); o.b.put(b); o.b.position(0).limit(b.length); o.flags = flags; o.time = time;
        if (!calls) { ready.add(o); notifyAll(); return; }
        // an app that has all of them has to give one back first
        int i; while ((i = place()) < 0) { try { wait(); } catch (InterruptedException e) { return; } if (run != id) return; }
        MediaCodec.BufferInfo n = new MediaCodec.BufferInfo(); held[i] = o; n.set(0, b.length, time, flags);
        Codec.tell(me.get(), 2, i, n);
    }
    private int place() { for (int i = 0; i < held.length; i++) if (held[i] == null) return i; return -1; }
    private void free(int i) { if (calls) { mine[i] = true; Codec.tell(me.get(), 1, i, null); } else spare.add(i); notifyAll(); }

    // ---- buffers ----
    private boolean pause(int id, long us, long end) {
        if (us == 0 || run != id) return false;
        long left = us < 0 ? 0 : (end - System.nanoTime() + 999999) / 1000000;
        if (us > 0 && left <= 0) return false;
        try { wait(left); } catch (InterruptedException e) { Thread.currentThread().interrupt(); return false; }
        return run == id;
    }
    synchronized int input(long us) {
        if (run == 0 || film() && surface()) throw new IllegalStateException(run == 0 ? "not running" : "the pictures come out of a surface");
        long end = System.nanoTime() + us * 1000;
        while (spare.isEmpty()) if (!pause(run, us, end)) return MediaCodec.INFO_TRY_AGAIN_LATER;
        int i = spare.poll(); mine[i] = true; return i;
    }
    synchronized void queue(int i, int off, int size, long time, int flags) {
        if (run == 0 || i < 0 || i >= mine.length || !mine[i]) throw new IllegalStateException("input buffer " + i + " is not yours");
        if (off < 0 || size < 0 || off + size > in[i].capacity()) throw new IllegalArgumentException("outside of the buffer");
        mine[i] = false;
        In n = new In(); n.i = i; n.off = off; n.size = size; n.time = time; n.flags = flags;
        todo.add(n); notifyAll();
    }
    synchronized int output(MediaCodec.BufferInfo b, long us) {
        if (run == 0) throw new IllegalStateException("not running");
        long end = System.nanoTime() + us * 1000; int i;
        while (ready.isEmpty() || !ready.peek().format && place() < 0) if (!pause(run, us, end)) return MediaCodec.INFO_TRY_AGAIN_LATER;
        Out o = ready.poll();
        if (o.format) return MediaCodec.INFO_OUTPUT_FORMAT_CHANGED;
        held[i = place()] = o; b.set(0, o.b.limit(), o.time, o.flags);
        return i;
    }
    synchronized void done(int i) { if (i < 0 || i >= held.length || held[i] == null) { if (run == 0) return; throw new IllegalStateException("output buffer " + i + " is not yours"); } held[i] = null; notifyAll(); }
    /** MediaCodec closes those it hands out: each time it is another view of the same memory. */
    synchronized ByteBuffer buffer(boolean input, int i) {
        ByteBuffer b = input ? i < 0 || i >= in.length ? null : in[i] : i < 0 || i >= held.length || held[i] == null ? null : held[i].b;
        return b == null ? null : Codec.view(((sun.nio.ch.DirectBuffer) b).address(), input ? b.capacity() : b.limit());
    }
    ByteBuffer[] buffers(boolean input) { ByteBuffer[] r = new ByteBuffer[input ? in.length : held.length]; if (input) for (int i = 0; i < r.length; i++) r[i] = buffer(true, i); return r; }
    /** A picture to be filled: three planes, one after the other, or two */
    Image image(int i) { ByteBuffer b = film() ? buffer(true, i) : null; return b == null ? null : Codec.image(b, w(), h(), num(MediaFormat.KEY_COLOR_FORMAT, 0) == HALF, false, 0); }
    Map<String, Object> format(boolean input) {
        if (!input && out != null) return new HashMap<>(out);
        Map<String, Object> m = new HashMap<>(format);
        if (input) { m.put(MediaFormat.KEY_MIME, film() ? MediaFormat.MIMETYPE_VIDEO_RAW : MediaFormat.MIMETYPE_AUDIO_RAW); if (film() && !surface()) { m.put(MediaFormat.KEY_STRIDE, w()); m.put(MediaFormat.KEY_SLICE_HEIGHT, h()); if (num(MediaFormat.KEY_COLOR_FORMAT, 0) == FLEXIBLE) m.put(MediaFormat.KEY_COLOR_FORMAT, PLANAR); } }
        return m;
    }

    // ---- what they say about themselves ----
    /** From the vendor and as quick as hardware, or only software */
    static int attributes(int i) { return 1 | (i == 1 ? 2 | 8 : 4); }
    static MediaCodecInfo.CodecCapabilities about(int i) throws ReflectiveOperationException {
        Map<String, Object> f = new HashMap<>(), c = new HashMap<>();
        f.put(MediaFormat.KEY_MIME, MIMES[i]); c.put(MediaFormat.KEY_MIME, MIMES[i]); c.put("max-concurrent-instances", i == 1 ? "1" : "8");
        MediaCodecInfo.CodecProfileLevel[] l = new MediaCodecInfo.CodecProfileLevel[i == 1 ? 2 : 1];
        for (int k = 0; k < l.length; k++) l[k] = new MediaCodecInfo.CodecProfileLevel();
        if (i == 0) {
            l[0].profile = MediaCodecInfo.CodecProfileLevel.AACObjectLC;
            c.put("max-channel-count", "2"); c.put("sample-rate-ranges", "8000,11025,12000,16000,22050,24000,32000,44100,48000,64000,88200,96000"); c.put("bitrate-range", "8000-512000");
            return Codec.caps(l, new int[0], true, f, c);
        }
        l[0].profile = MediaCodecInfo.CodecProfileLevel.AVCProfileBaseline; l[1].profile = 0x10000;
        for (MediaCodecInfo.CodecProfileLevel x : l) x.level = MediaCodecInfo.CodecProfileLevel.AVCLevel4;
        c.put("size-range", "16x16-1920x1920"); c.put("alignment", "2x2"); c.put("block-size", "16x16"); c.put("blocks-per-second-range", "1-245760"); c.put("block-count-range", "1-8192"); c.put("frame-rate-range", "1-60"); c.put("bitrate-range", "1-40000000"); c.put("feature-bitrate-modes", "VBR,CBR");
        return Codec.caps(l, new int[] { MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface, FLEXIBLE, PLANAR, HALF }, true, f, c);
    }
}
