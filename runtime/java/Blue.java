package tinydroid;

import android.bluetooth.*;
import android.bluetooth.le.*;
import android.os.*;
import android.util.Base64;
import java.util.*;
import org.json.*;

/**
 * Bluetooth with low energy, as far as the host has it. A host in a browser does not say what is around: its user picks a device while an app looks for some, and the app finds that one.
 * Everything goes over one line of text in each direction (`blue` out, `said` in), a JSON object with `op` or `ev`, the address `a` of the device and the number `h` of what it is about.
 */
final class Blue {
    private static final String LISTENS = "00002902-0000-1000-8000-00805f9b34fb";
    private static final int FAILED = 133;
    private static final Radio radio = Sys.implement(Radio.class);
    static final Gatt gatt = Sys.implement(Gatt.class);
    static boolean able() { return SystemProperties.getBoolean("tinydroid.blue", false); }
    /** An app that looks for devices has to be allowed to know where it is, and most see to it that the location is on. */
    static boolean wants() { return able() && Pm.get().app.requestedPermissions.contains("android.permission.BLUETOOTH_ADMIN"); }

    /** Somebody who looks for devices */
    private static final class Look { IScannerCallback to; boolean on; boolean once; Set<String> told = new HashSet<>(); }
    private static final class Found { String name; ScanRecord record; }
    /** A device that an app has to do with: who, and what its numbers mean */
    private static final class Peer { final Map<Integer, IBluetoothGattCallback> who = new LinkedHashMap<>(); boolean open; final Map<Integer, String> kind = new HashMap<>(); final Map<Integer, Integer> owner = new HashMap<>(); final Set<Integer> hears = new HashSet<>(); }
    private static final Map<Integer, Look> looks = new LinkedHashMap<>();
    private static final Map<Integer, IBluetoothGattCallback> clients = new HashMap<>();
    private static final Map<String, Found> found = new LinkedHashMap<>();
    private static final Map<String, Peer> peers = new HashMap<>();
    private static int last;

    private static void ask(Object... kv) { JSONObject o = new JSONObject(); try { for (int i = 0; i < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]); } catch (JSONException e) { throw new IllegalArgumentException(e); } Sys.host("blue " + o); }
    private interface Call { void to(IBluetoothGattCallback c) throws RemoteException; }
    private static void tell(Collection<IBluetoothGattCallback> l, Call c) { for (IBluetoothGattCallback x : new ArrayList<>(l)) try { c.to(x); } catch (RemoteException e) { } }
    private static BluetoothDevice device(String a) { return BluetoothAdapter.getDefaultAdapter().getRemoteDevice(a); }
    private static Peer peer(String a) { Peer p = peers.get(a); if (p == null) peers.put(a, p = new Peer()); return p; }

    /** Looks go on for as long as an app wants, and a device that is there is found again and again. */
    private static final Handler h = new Handler(Boot.looper);
    private static final Runnable again = new Runnable() { public void run() { boolean on = false; synchronized (Blue.class) { for (Look l : new ArrayList<>(looks.values())) if (l.on) { on = true; for (String a : new ArrayList<>(found.keySet())) show(l, a); } } if (on) h.postDelayed(this, 1000); } };
    private static void show(Look l, String a) {
        if (l.once && !l.told.add(a)) return;
        // (a browser does not say how near it is: at arm's length)
        ScanResult r = new ScanResult(device(a), 0b10000 | 1 | 2, 1, 0, 255, 127, -60, 0, found.get(a).record, SystemClock.elapsedRealtimeNanos());
        try { l.to.onScanResult(r); } catch (RemoteException e) { }
    }
    private static void look() {
        boolean on = false; for (Look l : looks.values()) on |= l.on;
        h.removeCallbacks(again);
        if (on) h.postDelayed(again, 50); else ask("op", "stop");
    }
    /** What a device says of itself, as it would travel through the air */
    private static ScanRecord record(String name, List<UUID> ids) {
        java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
        o.write(2); o.write(1); o.write(6);
        for (UUID u : ids) { o.write(17); o.write(7); for (int i = 0; i < 8; i++) o.write((int) (u.getLeastSignificantBits() >> 8 * i)); for (int i = 0; i < 8; i++) o.write((int) (u.getMostSignificantBits() >> 8 * i)); }
        if (name != null) { byte[] b = name.getBytes(java.nio.charset.StandardCharsets.UTF_8); int n = Math.min(b.length, 200); o.write(n + 1); o.write(9); o.write(b, 0, n); }
        return ScanRecord.parseFromBytes(o.toByteArray());
    }

    /** From the host, on the main thread */
    static void said(String s) throws JSONException { synchronized (Blue.class) {
        JSONObject o = new JSONObject(s);
        // while the app was away the host has let everything go
        if (o.getString("ev").equals("lost")) { for (Map.Entry<String, Peer> e : new ArrayList<>(peers.entrySet())) if (e.getValue().open) said("{\"ev\":\"gone\",\"a\":\"" + e.getKey() + "\"}"); return; }
        String a = o.getString("a");
        int n = o.optInt("h"), st = o.optBoolean("ok", true) ? BluetoothGatt.GATT_SUCCESS : FAILED;
        byte[] v = Base64.decode(o.optString("v"), Base64.DEFAULT);
        Peer p = peers.get(a);
        if (p == null && !o.getString("ev").equals("found")) return;
        switch (o.getString("ev")) {
            case "found": {
                ArrayList<UUID> ids = new ArrayList<>();
                JSONArray l = o.getJSONArray("services");
                for (int i = 0; i < l.length(); i++) ids.add(UUID.fromString(l.getString(i)));
                Found f = new Found(); f.name = o.isNull("name") ? null : o.getString("name"); f.record = record(f.name, ids);
                found.put(a, f);
                for (Look x : new ArrayList<>(looks.values())) if (x.on) show(x, a);
                break;
            }
            case "open": case "gone": {
                boolean on = o.getString("ev").equals("open") && st == 0;
                p.open = on;
                if (!on) p.hears.clear();
                for (Map.Entry<Integer, IBluetoothGattCallback> e : new ArrayList<>(p.who.entrySet())) try { e.getValue().onClientConnectionState(st, e.getKey(), on, a); } catch (RemoteException x) { }
                break;
            }
            case "services": {
                ArrayList<BluetoothGattService> r = new ArrayList<>();
                p.kind.clear(); p.owner.clear();
                JSONArray l = o.getJSONArray("list");
                for (int i = 0; i < l.length(); i++) {
                    JSONObject x = l.getJSONObject(i);
                    BluetoothGattService g = new BluetoothGattService(UUID.fromString(x.getString("u")), x.getInt("h"), BluetoothGattService.SERVICE_TYPE_PRIMARY);
                    JSONArray cs = x.getJSONArray("chars");
                    for (int j = 0; j < cs.length(); j++) {
                        JSONObject y = cs.getJSONObject(j);
                        BluetoothGattCharacteristic c = new BluetoothGattCharacteristic(UUID.fromString(y.getString("u")), y.getInt("h"), y.getInt("p"), 0);
                        JSONArray ds = y.getJSONArray("descs");
                        for (int k = 0; k < ds.length(); k++) { JSONObject z = ds.getJSONObject(k); int d = z.getInt("h"); c.addDescriptor(new BluetoothGattDescriptor(UUID.fromString(z.getString("u")), d, 0)); p.kind.put(d, z.getString("u")); p.owner.put(d, y.getInt("h")); }
                        g.addCharacteristic(c);
                    }
                    r.add(g);
                }
                tell(p.who.values(), c -> c.onSearchComplete(a, r, st));
                break;
            }
            case "read": if (p.owner.containsKey(n)) tell(p.who.values(), c -> c.onDescriptorRead(a, st, n, v)); else tell(p.who.values(), c -> c.onCharacteristicRead(a, st, n, v)); break;
            case "wrote": if (p.owner.containsKey(n)) tell(p.who.values(), c -> c.onDescriptorWrite(a, st, n)); else tell(p.who.values(), c -> c.onCharacteristicWrite(a, st, n)); break;
            case "value": if (p.hears.contains(n)) tell(p.who.values(), c -> c.onNotify(a, n, v)); break;
        }
    } }

    /** The switch, which is always on, and the ways to the other two */
    abstract static class Manager extends IBluetoothManager.Stub {
        public IBluetooth registerAdapter(IBluetoothManagerCallback c) { return radio; }
        public IBluetoothGatt getBluetoothGatt() { return gatt; }
        public boolean isEnabled() { return true; }
        public boolean enable(String pkg) { return true; }
        public boolean enableNoAutoConnect(String pkg) { return true; }
        public int getState() { return BluetoothAdapter.STATE_ON; }
        public String getName() { return "PhoneTab"; }
        public String getAddress() { return "02:00:00:00:00:00"; }
        public void registerStateChangeCallback(IBluetoothStateChangeCallback c) { h.post(() -> { try { c.onBluetoothStateChange(true); } catch (RemoteException e) { } }); }
    }
    abstract static class Radio extends IBluetooth.Stub {
        public int getState() { return BluetoothAdapter.STATE_ON; }
        public boolean enable(boolean quiet) { return true; }
        public String getName() { return "PhoneTab"; }
        public String getAddress() { return "02:00:00:00:00:00"; }
        public int getScanMode() { return BluetoothAdapter.SCAN_MODE_CONNECTABLE; }
        public BluetoothDevice[] getBondedDevices() { return new BluetoothDevice[0]; }
        public int getBondState(BluetoothDevice d) { return BluetoothDevice.BOND_NONE; }
        public int getConnectionState(BluetoothDevice d) { synchronized (Blue.class) { Peer p = peers.get(d.getAddress()); return p != null && p.open ? 1 : 0; } }
        public String getRemoteName(BluetoothDevice d) { synchronized (Blue.class) { Found f = found.get(d.getAddress()); return f == null ? null : f.name; } }
        public String getRemoteAlias(BluetoothDevice d) { return getRemoteName(d); }
        public int getRemoteType(BluetoothDevice d) { return BluetoothDevice.DEVICE_TYPE_LE; }
        public int getLeMaximumAdvertisingDataLength() { return 31; }
    }
    /** What apps do as a client; nobody here can be a device for others */
    abstract static class Gatt extends IBluetoothGatt.Stub {
        public void registerScanner(IScannerCallback c, WorkSource w) { int id; synchronized (Blue.class) { Look l = new Look(); l.to = c; looks.put(id = ++last, l); } try { c.onScannerRegistered(0, id); } catch (RemoteException e) { } }
        public void unregisterScanner(int id) { synchronized (Blue.class) { looks.remove(id); look(); } }
        public void startScan(int id, ScanSettings s, List<ScanFilter> filters, List storages, String pkg, String feature) { synchronized (Blue.class) {
            Look l = looks.get(id);
            if (l == null) return;
            l.on = true; l.once = s != null && s.getCallbackType() != ScanSettings.CALLBACK_TYPE_ALL_MATCHES; l.told.clear();
            JSONArray want = new JSONArray();
            if (filters != null) for (ScanFilter f : filters) {
                JSONObject o = new JSONObject();
                try {
                    if (f.getServiceUuid() != null) o.put("service", f.getServiceUuid().toString());
                    if (f.getDeviceName() != null) o.put("name", f.getDeviceName());
                    if (f.getManufacturerId() >= 0) o.put("maker", f.getManufacturerId());
                    if (f.getDeviceAddress() != null) o.put("a", f.getDeviceAddress());
                } catch (JSONException e) { }
                want.put(o);
            }
            ask("op", "scan", "want", want, "uuids", new JSONArray(Arrays.asList(Sys.uuids())));
            look();
        } }
        public void stopScan(int id) { synchronized (Blue.class) { Look l = looks.get(id); if (l != null) l.on = false; look(); } }

        public void registerClient(ParcelUuid u, IBluetoothGattCallback c) { int id; synchronized (Blue.class) { clients.put(id = ++last, c); } try { c.onClientRegistered(0, id); } catch (RemoteException e) { } }
        public void unregisterClient(int id) { synchronized (Blue.class) { clients.remove(id); for (Map.Entry<String, Peer> e : peers.entrySet()) if (e.getValue().who.remove(id) != null && e.getValue().who.isEmpty()) ask("op", "close", "a", e.getKey()); } }
        public void clientConnect(int id, String a, boolean direct, int transport, boolean opportunistic, int phy) { synchronized (Blue.class) {
            Peer p = peer(a); IBluetoothGattCallback c = clients.get(id);
            if (c == null) return;
            p.who.put(id, c);
            if (p.open) h.post(() -> { try { c.onClientConnectionState(0, id, true, a); } catch (RemoteException e) { } }); else ask("op", "open", "a", a, "uuids", new JSONArray(Arrays.asList(Sys.uuids())));
        } }
        public void clientDisconnect(int id, String a) { synchronized (Blue.class) {
            Peer p = peer(a); IBluetoothGattCallback c = clients.get(id);
            if (p.who.size() > 1) { p.who.remove(id); h.post(() -> { try { c.onClientConnectionState(0, id, false, a); } catch (RemoteException e) { } }); } else ask("op", "close", "a", a);
        } }
        public void discoverServices(int id, String a) { ask("op", "find", "a", a); }
        public void discoverServiceByUuid(int id, String a, ParcelUuid u) { ask("op", "find", "a", a); }
        public void readCharacteristic(int id, String a, int n, int auth) { ask("op", "read", "a", a, "h", n); }
        public void readDescriptor(int id, String a, int n, int auth) { ask("op", "read", "a", a, "h", n); }
        public void writeCharacteristic(int id, String a, int n, int type, int auth, byte[] v) { ask("op", "write", "a", a, "h", n, "v", Base64.encodeToString(v, Base64.NO_WRAP), "quick", type == BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE); }
        public void writeDescriptor(int id, String a, int n, int auth, byte[] v) {
            Integer owner; boolean ear; synchronized (Blue.class) { Peer p = peer(a); owner = p.owner.get(n); ear = LISTENS.equals(p.kind.get(n)); }
            // the host does this itself when it begins to listen
            if (ear) ask("op", "hear", "a", a, "h", owner, "d", n, "on", v.length > 0 && v[0] != 0); else ask("op", "write", "a", a, "h", n, "v", Base64.encodeToString(v, Base64.NO_WRAP), "quick", false);
        }
        public void registerForNotification(int id, String a, int n, boolean on) { synchronized (Blue.class) { if (on) peer(a).hears.add(n); else peer(a).hears.remove(n); } }
        public void configureMTU(int id, String a, int mtu) { answer(a, c -> c.onConfigureMTU(a, Math.min(mtu, 517), 0)); }
        public void readRemoteRssi(int id, String a) { answer(a, c -> c.onReadRemoteRssi(a, 0, FAILED)); }
        public void clientReadPhy(int id, String a) { answer(a, c -> c.onPhyRead(a, 1, 1, 0)); }
        public void clientSetPreferredPhy(int id, String a, int tx, int rx, int o) { answer(a, c -> c.onPhyUpdate(a, 1, 1, 0)); }
        private static void answer(String a, Call c) { h.post(() -> { synchronized (Blue.class) { Peer p = peers.get(a); if (p != null) tell(p.who.values(), c); } }); }
        public List<BluetoothDevice> getDevicesMatchingConnectionStates(int[] states) { ArrayList<BluetoothDevice> l = new ArrayList<>(); synchronized (Blue.class) { for (Map.Entry<String, Peer> e : peers.entrySet()) for (int s : states) if (s == (e.getValue().open ? BluetoothProfile.STATE_CONNECTED : BluetoothProfile.STATE_DISCONNECTED)) l.add(device(e.getKey())); } return l; }
        public void startAdvertisingSet(AdvertisingSetParameters p, AdvertiseData d, AdvertiseData r, PeriodicAdvertisingParameters pp, AdvertiseData pd, int ms, int n, IAdvertisingSetCallback c) { try { c.onAdvertisingSetStarted(0, 0, AdvertisingSetCallback.ADVERTISE_FAILED_FEATURE_UNSUPPORTED); } catch (RemoteException e) { } }
    }
}
