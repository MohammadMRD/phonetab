package tinydroid;

import android.content.pm.PackageParser;
import android.content.pm.Signature;

/**
 * microG, the free stand-in for Google's services, if the owner of the device has installed it. Nothing here pretends to be Google unless he has: apps accept
 * `com.google.android.gms` only with Google's signature, so microG's two packages, and only those that microG's own key has signed, are reported with the signature that
 * they ask for in their manifest (`fake-signature`), as LineageOS does it. The services, pages, receivers and providers of `com.google.android.gms` run in the process of
 * the app that asks. Of the store only the name is there: nobody is sent to it for licences or purchases, and nothing here makes up an answer about those or about
 * the integrity of the device.
 */
final class Gms {
    static final String GMS = "com.google.android.gms", STORE = "com.android.vending";
    /** SHA-256 of the certificate of microG's key ("O=NOGAPPS Project, C=DE") */
    private static final String KEY = "9bd06727e62796c0130eb6dab39b73157451582cbd138e86c468acc395d14165";
    private static final PackageParser.Package[] known = new PackageParser.Package[2];
    private static final boolean[] asked = new boolean[2];

    static boolean named(String pkg) { return GMS.equals(pkg) || STORE.equals(pkg); }
    /** Does what belongs to this package run beside the app? */
    static boolean runs(String pkg) { return GMS.equals(pkg); }
    private static boolean ours(byte[] cert) {
        try { StringBuilder s = new StringBuilder(); for (byte b : java.security.MessageDigest.getInstance("SHA-256").digest(cert)) s.append(String.format("%02x", b)); return KEY.contentEquals(s); } catch (java.security.GeneralSecurityException e) { return false; }
    }
    /** One of the two as it is installed, null: it is not, or somebody else has signed it. Asked once: a new app begins a new process. */
    static synchronized PackageParser.Package pkg(String n) {
        int k = GMS.equals(n) ? 0 : 1;
        if (asked[k]) return known[k];
        asked[k] = true;
        Apps.App a = Apps.find(n);
        if (a == null) return null;
        try {
            byte[][] c = Sys.certs(Bundles.base(a.file));
            if (c == null || c.length != 2 || !ours(c[1])) { android.util.Log.w("tinydroid", n + " is not signed by microG: it stays an app like any other"); return null; }
            return known[k] = Pm.get().read(a.file);
        } catch (Exception e) { android.util.Log.w("tinydroid", "microG", e); return null; }
    }
    /** An intent for a page of microG, or what comes back from one. The same names mean other classes there, so it goes through a parcel, as between two processes. */
    static android.content.Intent copy(android.content.Intent i) {
        android.os.Parcel p = android.os.Parcel.obtain();
        try { i.writeToParcel(p, 0); p.setDataPosition(0); return android.content.Intent.CREATOR.createFromParcel(p); } finally { p.recycle(); }
    }
    /** The signature that others get to see, for a package that was just read with its own */
    static void sign(PackageParser.Package p) {
        PackageParser.SigningDetails d = p.mSigningDetails;
        String as = p.mAppMetaData == null ? null : p.mAppMetaData.getString("fake-signature");
        if (as == null || !named(p.packageName) || d.signatures == null || d.signatures.length != 1 || !ours(d.signatures[0].toByteArray())) return;
        p.mSigningDetails = new PackageParser.SigningDetails(new Signature[] { new Signature(as) }, d.signatureSchemeVersion, null, null);
        android.util.Log.i("tinydroid", "microG: " + p.packageName + " is shown with the signature that it asks for");
    }
}
