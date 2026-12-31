package tinydroid;

import android.hardware.camera2.*;
import android.os.Parcel;
import android.util.LongSparseArray;
import android.util.SparseArray;
import java.lang.reflect.*;
import java.util.ArrayList;
import java.util.HashMap;

/**
 * What a camera says about itself and about each picture, in place of the natives of CameraMetadataNative (core/src/fw/camera.rs): bytes under a number for each name.
 * The framework turns them into objects itself, and for that only needs to know what kind of number the bytes are. That follows from the type that each key has in Java,
 * so the table is made out of the keys that the framework declares. Other names get a number when somebody asks, and no value ever.
 */
final class CamMeta {
    private static final int BYTE = 0, INT = 1, FLOAT = 2, LONG = 3, DOUBLE = 4, RATIONAL = 5;
    private static final LongSparseArray<SparseArray<byte[]>> all = new LongSparseArray<>();
    private static long last;
    private static HashMap<String, Integer> tags;
    private static final ArrayList<Integer> types = new ArrayList<>();

    private static int type(Type t) {
        if (t instanceof GenericArrayType) return type(((GenericArrayType) t).getGenericComponentType());
        // a Range or a Pair of something
        if (t instanceof ParameterizedType) return type(((ParameterizedType) t).getActualTypeArguments()[0]);
        if (!(t instanceof Class)) return INT;
        Class<?> c = (Class<?>) t;
        if (c.isArray()) return type(c.getComponentType());
        if (c == byte.class || c == Byte.class || c == boolean.class || c == Boolean.class || c == String.class) return BYTE;
        if (c == long.class || c == Long.class || c == android.hardware.camera2.params.StreamConfigurationDuration.class) return LONG;
        if (c == float.class || c == Float.class || c == android.util.SizeF.class) return FLOAT;
        if (c == double.class || c == Double.class) return DOUBLE;
        if (c == android.util.Rational.class || c == android.hardware.camera2.params.ColorSpaceTransform.class) return RATIONAL;
        return INT;
    }
    private static synchronized int tag(String name, Type t) {
        if (tags == null) {
            tags = new HashMap<>();
            for (Class<?> c : new Class<?>[] { CameraCharacteristics.class, CaptureRequest.class, CaptureResult.class }) for (Field f : c.getDeclaredFields()) try {
                if (!Modifier.isStatic(f.getModifiers())) continue;
                f.setAccessible(true);
                Object k = f.get(null);
                android.hardware.camera2.impl.CameraMetadataNative.Key<?> n = k instanceof CameraCharacteristics.Key ? ((CameraCharacteristics.Key<?>) k).getNativeKey() : k instanceof CaptureRequest.Key ? ((CaptureRequest.Key<?>) k).getNativeKey() : k instanceof CaptureResult.Key ? ((CaptureResult.Key<?>) k).getNativeKey() : null;
                if (n != null) tag(n.getName(), n.getTypeReference().getType());
            } catch (ReflectiveOperationException e) { }
        }
        Integer i = tags.get(name);
        if (i == null) { types.add(type(t)); tags.put(name, i = types.size()); }
        return i;
    }
    /** The number that a key of the framework has here */
    static int tag(CameraCharacteristics.Key<?> k) { return k.getNativeKey().getTag(); }
    static int tag(CaptureRequest.Key<?> k) { return k.getNativeKey().getTag(); }
    static int tag(CaptureResult.Key<?> k) { return k.getNativeKey().getTag(); }
    private static synchronized SparseArray<byte[]> of(long p) { SparseArray<byte[]> m = all.get(p); if (m == null) throw new IllegalStateException("Metadata object was already closed"); return m; }

    /** The numbers of everything that is in there, in order */
    static int[] tags(long p) { SparseArray<byte[]> m = of(p); int[] r = new int[m.size()]; for (int i = 0; i < r.length; i++) r[i] = m.keyAt(i); return r; }

    static synchronized long nativeAllocate() { all.put(++last, new SparseArray<>()); return last; }
    static synchronized long nativeAllocateCopy(long p) { all.put(++last, of(p).clone()); return last; }
    static synchronized void nativeClose(long p) { all.remove(p); }
    static void nativeDump(long p) { }
    static ArrayList nativeGetAllVendorKeys(long p, Class c) { return new ArrayList<>(); }
    static int nativeGetEntryCount(long p) { return of(p).size(); }
    static boolean nativeIsEmpty(long p) { return of(p).size() == 0; }
    static int nativeGetTagFromKey(String name, long vendor) { return tag(name, int.class); }
    static int nativeGetTagFromKeyLocal(long p, String name) { return tag(name, int.class); }
    static synchronized int nativeGetTypeFromTag(int tag, long vendor) { tag("", int.class); if (tag < 1 || tag > types.size()) throw new IllegalArgumentException("Tag " + tag + " not found"); return types.get(tag - 1); }
    static int nativeGetTypeFromTagLocal(long p, int tag) { return nativeGetTypeFromTag(tag, 0); }
    static byte[] nativeReadValues(int tag, long p) { return of(p).get(tag); }
    static void nativeWriteValues(int tag, byte[] b, long p) { if (b == null) of(p).remove(tag); else of(p).put(tag, b); }
    static int nativeSetupGlobalVendorTagDescriptor() { return 0; }
    static synchronized void nativeSwap(long p, long q) { SparseArray<byte[]> a = of(p); all.put(p, of(q)); all.put(q, a); }
    // (the numbers hold in this process only, and nothing else ever reads them)
    static void nativeWriteToParcel(Parcel to, long p) { SparseArray<byte[]> m = of(p); to.writeInt(m.size()); for (int i = 0; i < m.size(); i++) { to.writeInt(m.keyAt(i)); to.writeByteArray(m.valueAt(i)); } }
    static void nativeReadFromParcel(Parcel from, long p) { SparseArray<byte[]> m = of(p); m.clear(); for (int n = from.readInt(); n > 0; n--) { int t = from.readInt(); m.put(t, from.createByteArray()); } }
}
