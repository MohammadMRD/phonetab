package tinydroid;

import android.app.PendingIntent;
import android.content.Intent;
import android.location.*;
import android.os.*;
import com.android.internal.location.ProviderProperties;
import java.util.*;

/**
 * Where the device is: what the page around it says (the property tinydroid.place: latitude, longitude, metres that it may be off). As long as it says nothing, there is nothing
 * that knows a location, as before. Apps hear it only with the permission that they have to ask for.
 */
abstract class Places extends ILocationManager.Stub {
    private static final String[] BY = { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.FUSED_PROVIDER, LocationManager.PASSIVE_PROVIDER };
    static final String[] FEATURES = { "android.hardware.location", "android.hardware.location.gps", "android.hardware.location.network" };
    /** Somebody who wants to hear of it: how often in ms, how many times still, and what was said last */
    private static final class Ear { ILocationListener l; PendingIntent p; String by; long every, next, end; int left; String last; }
    private final List<Ear> ears = new ArrayList<>();
    private final Handler main = new Handler(Boot.looper);
    private final Runnable round = this::round;

    private static String said() { return SystemProperties.get("tinydroid.place", ""); }
    /** Is there anything to tell? */
    static boolean known() { return !said().isEmpty(); }
    private static final String FINE = "android.permission.ACCESS_FINE_LOCATION", ROUGH = "android.permission.ACCESS_COARSE_LOCATION";
    // (what somebody has allowed, and not what `lends` says)
    private static boolean may() { return Pm.granted.contains(FINE) || Pm.granted.contains(ROUGH); }
    private static boolean fuzzy() { return !Pm.granted.contains(FINE); }
    /** microG works in the process of the app, and waits until it has all of these itself, also those that the app never asks for. On a phone Google's services have them. It gets them
     *  as soon as the app may know the place; how exactly is up to `now`. */
    static boolean lends(String perm) { return (perm.equals(FINE) || perm.equals(ROUGH) || perm.equals("android.permission.ACCESS_BACKGROUND_LOCATION")) && may() && Gms.pkg(Gms.GMS) != null; }
    /** May the app know it? One that was made before apps had to ask does not expect a no: it hears nothing. */
    private static boolean ok() {
        if (may()) return true;
        if (Pm.get().app.applicationInfo.targetSdkVersion < 23) return false;
        throw new SecurityException("uid " + android.os.Process.myUid() + " does not have android.permission.ACCESS_COARSE_LOCATION or android.permission.ACCESS_FINE_LOCATION.");
    }
    private static Location now(String by) {
        String[] s = said().split(" ");
        if (s.length != 3) return null;
        Location l = new Location(by == null ? LocationManager.GPS_PROVIDER : by);
        double lat = Double.parseDouble(s[0]), lon = Double.parseDouble(s[1]);
        float off = Float.parseFloat(s[2]);
        // who may know it only roughly gets a place within about two kilometres
        if (fuzzy()) { lat = Math.round(lat * 50) / 50.; lon = Math.round(lon * 50) / 50.; off = Math.max(off, 2000); }
        l.setLatitude(lat); l.setLongitude(lon); l.setAccuracy(off);
        l.setTime(System.currentTimeMillis()); l.setElapsedRealtimeNanos(SystemClock.elapsedRealtimeNanos());
        return l;
    }

    public List<String> getAllProviders() { return said().isEmpty() ? new ArrayList<>(Arrays.asList(LocationManager.PASSIVE_PROVIDER)) : new ArrayList<>(Arrays.asList(BY)); }
    public List<String> getProviders(Criteria c, boolean on) { List<String> l = getAllProviders(); l.remove(LocationManager.FUSED_PROVIDER); return l; }
    public String getBestProvider(Criteria c, boolean on) { return said().isEmpty() ? null : LocationManager.GPS_PROVIDER; }
    public boolean isProviderEnabledForUser(String by, int user) { return getAllProviders().contains(by); }
    public boolean isLocationEnabledForUser(int user) { return !said().isEmpty(); }
    public ProviderProperties getProviderProperties(String by) { return getAllProviders().contains(by) ? new ProviderProperties(false, false, false, false, false, false, false, Criteria.POWER_LOW, Criteria.ACCURACY_FINE) : null; }
    public Location getLastLocation(LocationRequest r, String pkg, String feature) { return ok() ? now(r == null ? null : r.getProvider()) : null; }
    public boolean getCurrentLocation(LocationRequest r, ICancellationSignal stop, ILocationListener l, String pkg, String feature, String id) {
        Location at = ok() ? now(r.getProvider()) : null;
        if (at == null) return false;
        main.post(() -> { try { l.onLocationChanged(at); } catch (RemoteException e) { } });
        return true;
    }
    public void requestLocationUpdates(LocationRequest r, ILocationListener l, PendingIntent p, String pkg, String feature, String id) {
        if (!ok()) return;
        removeUpdates(l, p);
        Ear e = new Ear();
        e.l = l; e.p = p; e.by = r.getProvider(); e.every = Math.max(1000, r.getInterval()); e.left = r.getNumUpdates(); e.end = r.getExpireAt();
        ears.add(e);
        main.removeCallbacks(round); main.post(round);
    }
    public void removeUpdates(ILocationListener l, PendingIntent p) { for (Iterator<Ear> i = ears.iterator(); i.hasNext(); ) { Ear e = i.next(); if (l != null ? e.l != null && e.l.asBinder() == l.asBinder() : p != null && p.equals(e.p)) i.remove(); } }
    /** Everybody whose time has come hears where the device is. */
    private void round() {
        long t = SystemClock.elapsedRealtime(), next = Long.MAX_VALUE;
        for (Ear e : new ArrayList<>(ears)) {
            if (t >= e.end) { ears.remove(e); continue; }
            Location at = t >= e.next && may() ? now(e.by) : null;
            if (at != null) {
                try { if (e.l != null) e.l.onLocationChanged(at); else e.p.send(android.app.ActivityThread.currentApplication(), 0, new Intent().putExtra(LocationManager.KEY_LOCATION_CHANGED, at)); } catch (RemoteException | PendingIntent.CanceledException x) { ears.remove(e); continue; }
                e.next = t + e.every;
                if (e.left != Integer.MAX_VALUE && --e.left <= 0) { ears.remove(e); continue; }
            }
            // where nothing is known yet somebody may say it soon
            next = Math.min(next, Math.max(e.next, t + 1000));
        }
        main.removeCallbacks(round);
        if (next != Long.MAX_VALUE) main.postDelayed(round, next - t);
    }
}
