package tinydroid;

import android.os.*;
import android.view.*;
import java.util.*;

/** A controller for games that the host has: what kind of device apps see, its buttons, and its sticks. */
final class Pad {
    static final int ID = 2;
    private static final int KEYS = InputDevice.SOURCE_KEYBOARD | InputDevice.SOURCE_GAMEPAD;
    /** What the host says of the sticks, in this order. The triggers have two names, and games ask for either. */
    private static final int[][] AXES = { { MotionEvent.AXIS_X }, { MotionEvent.AXIS_Y }, { MotionEvent.AXIS_Z }, { MotionEvent.AXIS_RZ }, { MotionEvent.AXIS_LTRIGGER, MotionEvent.AXIS_BRAKE }, { MotionEvent.AXIS_RTRIGGER, MotionEvent.AXIS_GAS }, { MotionEvent.AXIS_HAT_X }, { MotionEvent.AXIS_HAT_Y } };
    static String name;
    private static int generation = 1;
    private static final List<android.hardware.input.IInputDevicesChangedListener> ears = new java.util.concurrent.CopyOnWriteArrayList<>();
    private static final android.util.SparseArray<Long> held = new android.util.SparseArray<>();

    static int[] ids() { return name == null ? new int[] { -1, 1 } : new int[] { -1, 1, ID }; }
    static void hear(android.hardware.input.IInputDevicesChangedListener l) { ears.add(l); }
    static boolean has(int key) { return key >= KeyEvent.KEYCODE_BUTTON_A && key <= KeyEvent.KEYCODE_BUTTON_MODE && key != KeyEvent.KEYCODE_BUTTON_C && key != KeyEvent.KEYCODE_BUTTON_Z; }
    static int sources() { return KEYS | InputDevice.SOURCE_JOYSTICK; }
    static void ranges(InputDevice d) throws ReflectiveOperationException {
        java.lang.reflect.Method m = InputDevice.class.getDeclaredMethod("addMotionRange", int.class, int.class, float.class, float.class, float.class, float.class, float.class);
        m.setAccessible(true);
        for (int i = 0; i < AXES.length; i++) for (int a : AXES[i]) m.invoke(d, a, InputDevice.SOURCE_JOYSTICK, i == 4 || i == 5 ? 0f : -1f, 1f, i < 4 ? 0.1f : 0f, 0f, 0f);
    }
    private static void changed() {
        generation++;
        int[] v = name == null ? new int[] { -1, 1, 1, 1 } : new int[] { -1, 1, 1, 1, ID, generation };
        for (android.hardware.input.IInputDevicesChangedListener l : ears) try { l.onInputDevicesChanged(v); } catch (RemoteException e) { }
    }
    static int generation() { return generation; }
    /** From the host, on the main thread */
    static void said(String s) {
        String[] w = s.split(" ");
        long now = SystemClock.uptimeMillis();
        switch (w[0]) {
            case "on": name = s.substring(3); changed(); break;
            case "off": for (int i = held.size() - 1; i >= 0; i--) key(1, held.keyAt(i), now); name = null; changed(); break;
            case "k": if (name != null) key(Integer.parseInt(w[1]), Integer.parseInt(w[2]), now); break;
            case "m": {
                if (name == null) break;
                MotionEvent.PointerProperties p = new MotionEvent.PointerProperties();
                MotionEvent.PointerCoords c = new MotionEvent.PointerCoords();
                for (int i = 0; i < AXES.length; i++) for (int a : AXES[i]) c.setAxisValue(a, Float.parseFloat(w[i + 1]));
                Wm.get().aside(MotionEvent.obtain(now, now, MotionEvent.ACTION_MOVE, 1, new MotionEvent.PointerProperties[] { p }, new MotionEvent.PointerCoords[] { c }, 0, 0, 1f, 1f, ID, 0, InputDevice.SOURCE_JOYSTICK, 0));
                break;
            }
        }
    }
    private static void key(int action, int key, long now) {
        Long down = held.get(key);
        if (action == 0) held.put(key, down = now); else { if (down == null) return; held.remove(key); }
        Wm.get().aside(new KeyEvent(down, now, action, key, 0, 0, ID, 0, KeyEvent.FLAG_FROM_SYSTEM, KEYS));
    }
}
