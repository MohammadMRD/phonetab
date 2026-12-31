package tinydroid;

import android.app.Activity;
import android.content.Intent;
import android.graphics.*;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.*;
import android.provider.OpenableColumns;
import android.text.TextUtils;
import android.view.*;
import android.widget.*;
import java.io.*;

import static tinydroid.Sys.tr;

/** Shows a picture and plays a film or a sound, for apps that open one and for the files of the device, unless another app is there for that. It runs in the app that asks: "back" leads there. */
public final class Show extends Activity {
    /** Is this something to look at or to listen to? */
    static boolean takes(Intent i, String type) {
        if (!Intent.ACTION_VIEW.equals(i.getAction()) || i.getData() == null || !"content".equals(i.getScheme()) && !"file".equals(i.getScheme())) return false;
        String t = kind(i, type);
        return t.startsWith("video/") || t.startsWith("audio/") || t.startsWith("image/") && !t.contains("svg");
    }
    private static String kind(Intent i, String type) {
        if (type == null) type = i.getType();
        if ((type == null || type.startsWith("*")) && "content".equals(i.getScheme())) try { type = Boot.thread.getApplication().getContentResolver().getType(i.getData()); } catch (RuntimeException e) { }
        return type != null ? type : String.valueOf(Store.mime(String.valueOf(i.getData().getLastPathSegment())));
    }
    static Intent of(Intent i, String type) { return new Intent(i).setDataAndType(i.getData(), kind(i, type)).setComponent(new android.content.ComponentName("android", "tinydroid.Show")); }

    private static final int WHITE = 0xffdfe6fb, BLUE = 0xff5f7bff;
    private final Handler h = new Handler(Looper.getMainLooper());
    private VideoView film; private SeekBar bar; private TextView at, all; private View head, foot; private Knob knob;
    private boolean sound, ready, held; private int stood;
    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }
    private TextView text(float size) { TextView t = new TextView(this); t.setTextColor(WHITE); t.setTextSize(size); return t; }

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        Uri u = getIntent().getData(); String type = String.valueOf(getIntent().getType());
        if (u == null) { finish(); return; }
        sound = type.startsWith("audio/");
        Window w = getWindow();
        w.setStatusBarColor(0); w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xff0b1020);
        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL); top.setPaddingRelative(dp(20), dp(24), dp(8), 0); top.setBackgroundColor(0xb30b1020);
        TextView n = text(17);
        n.setText(name(u)); n.setSingleLine(); n.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        top.addView(n, new LinearLayout.LayoutParams(0, -2, 1));
        TextView o = text(14);
        o.setText(tr("Open with")); o.setGravity(Gravity.CENTER); o.setPadding(dp(12), 0, dp(12), 0);
        o.setOnClickListener(v -> startActivity(Share.sheet(new Intent(Intent.ACTION_VIEW).setDataAndType(u, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)).putExtra(Share.SHOWN, true)));
        top.addView(o, new LinearLayout.LayoutParams(-2, dp(52)));
        if (type.startsWith("image/")) {
            Bitmap p = picture(u);
            if (p == null) root.addView(sorry(), new FrameLayout.LayoutParams(-1, -1));
            else { ImageView i = new ImageView(this); i.setImageBitmap(p); i.setScaleType(ImageView.ScaleType.FIT_CENTER); root.addView(i, new FrameLayout.LayoutParams(-1, -1)); }
        } else play(root, u);
        root.addView(head = top, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));
        setContentView(root);
    }
    private TextView sorry() { TextView t = text(15); t.setText(tr("The file can't be read.")); t.setGravity(Gravity.CENTER); return t; }
    private void play(FrameLayout root, Uri u) {
        film = new VideoView(this);
        // where a film is, one looks through a hole in the window: a sound needs none, and a film only once there is a picture
        root.addView(film, sound ? new FrameLayout.LayoutParams(1, 1, Gravity.BOTTOM) : new FrameLayout.LayoutParams(-1, -1, Gravity.CENTER));
        if (sound) root.addView(new Wave(), new FrameLayout.LayoutParams(dp(120), dp(120), Gravity.CENTER)); else film.setBackgroundColor(0xff0b1020);
        LinearLayout f = new LinearLayout(this);
        f.setGravity(Gravity.CENTER_VERTICAL); f.setPaddingRelative(dp(8), dp(8), dp(20), dp(12)); f.setBackgroundColor(0xb30b1020);
        f.addView(knob = new Knob(), new LinearLayout.LayoutParams(dp(52), dp(52)));
        at = text(13); all = text(13);
        // figures that change stand where they are
        for (TextView t : new TextView[] { at, all }) { t.setFontFeatureSettings("tnum"); t.setText("0:00"); }
        f.addView(at);
        bar = new SeekBar(this);
        bar.setProgressTintList(android.content.res.ColorStateList.valueOf(BLUE)); bar.setThumbTintList(android.content.res.ColorStateList.valueOf(-1)); bar.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(0xff8fa3e8));
        f.addView(bar, new LinearLayout.LayoutParams(0, dp(48), 1));
        f.addView(all);
        root.addView(foot = f, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        root.setOnClickListener(v -> { if (head.getVisibility() == View.VISIBLE && film.isPlaying() && !sound) controls(false); else controls(true); });
        knob.setOnClickListener(v -> turn());
        bar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onStartTrackingTouch(SeekBar s) { held = true; }
            public void onStopTrackingTouch(SeekBar s) { held = false; film.seekTo(s.getProgress()); controls(true); }
            public void onProgressChanged(SeekBar s, int v, boolean own) { at.setText(time(v)); if (own && !held) film.seekTo(v); }
        });
        film.setOnPreparedListener(m -> { ready = true; film.setBackground(null); bar.setMax(film.getDuration()); all.setText(time(film.getDuration())); if (stood > 0) film.seekTo(stood); else film.start(); controls(true); });
        film.setOnCompletionListener(m -> { bar.setProgress(bar.getMax()); controls(true); });
        film.setOnErrorListener((m, a, b) -> { film.setVisibility(View.GONE); foot.setVisibility(View.GONE); root.addView(sorry(), 0, new FrameLayout.LayoutParams(-1, -1)); return true; });
        film.setVideoURI(u);
    }
    /** Minutes and seconds, and hours if there are some */
    private static String time(int ms) { int s = ms / 1000; return s < 3600 ? String.format(Boot.locale(), "%d:%02d", s / 60, s % 60) : String.format(Boot.locale(), "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60); }
    private void turn() {
        if (!ready) return;
        if (film.isPlaying()) film.pause(); else { if (bar.getProgress() >= bar.getMax()) film.seekTo(0); film.start(); }
        controls(true);
    }
    private final Runnable away = () -> controls(false), beat = new Runnable() { public void run() { if (ready && film.isPlaying()) { if (!held) bar.setProgress(film.getCurrentPosition()); h.postDelayed(this, 200); } knob.invalidate(); } };
    /** Name and controls are there, or go: a film that plays has the screen for itself after a while. */
    private void controls(boolean on) {
        h.removeCallbacks(away); h.removeCallbacks(beat); h.post(beat);
        head.setVisibility(on ? View.VISIBLE : View.GONE); foot.setVisibility(on ? View.VISIBLE : View.GONE);
        if (on && !sound && !held && film.isPlaying()) h.postDelayed(away, 3000);
    }
    @Override public boolean onKeyDown(int k, KeyEvent e) {
        if (film == null || !ready) return super.onKeyDown(k, e);
        switch (k) {
            case KeyEvent.KEYCODE_SPACE: case KeyEvent.KEYCODE_ENTER: case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: turn(); return true;
            case KeyEvent.KEYCODE_DPAD_LEFT: case KeyEvent.KEYCODE_DPAD_RIGHT: { int to = Math.max(0, Math.min(bar.getMax(), film.getCurrentPosition() + (k == KeyEvent.KEYCODE_DPAD_LEFT ? -5000 : 5000))); film.seekTo(to); bar.setProgress(to); controls(true); return true; }
        }
        return super.onKeyDown(k, e);
    }
    @Override protected void onPause() { super.onPause(); if (film != null && ready) { stood = Math.max(1, film.getCurrentPosition()); film.pause(); controls(true); } }
    @Override protected void onDestroy() { super.onDestroy(); h.removeCallbacksAndMessages(null); }

    /** What stands there instead of a picture when there is only something to hear: a tile like those of the home screen */
    private final class Wave extends View {
        private final Paint p = new Paint(1);
        Wave() { super(Show.this); }
        @Override protected void onDraw(Canvas c) {
            float w = getWidth(), q = w * .025f;
            p.setColor(0xff1b2547); c.drawRoundRect(0, 0, w, w, w * .26f, w * .26f, p);
            float[] l = { .1f, .2f, .32f, .16f, .26f, .12f };
            for (int i = 0; i < l.length; i++) { float x = w * (.25f + .1f * i); p.setColor(i % 2 == 0 ? 0xff8fa3e8 : WHITE); c.drawRoundRect(x - q, w * (.5f - l[i]), x + q, w * (.5f + l[i]), q, q, p); }
        }
    }
    /** Two bars while it plays, or a triangle */
    private final class Knob extends View {
        private final Paint p = new Paint(1);
        Knob() { super(Show.this); setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x33ffffff), null, null)); }
        @Override protected void onDraw(Canvas c) {
            float x = getWidth() / 2f, y = getHeight() / 2f, r = dp(9);
            p.setColor(-1);
            if (ready && film.isPlaying()) { float q = dp(1.5f); c.drawRoundRect(x - r * .8f, y - r, x - r * .2f, y + r, q, q, p); c.drawRoundRect(x + r * .2f, y - r, x + r * .8f, y + r, q, q, p); return; }
            Path t = new Path(); t.moveTo(x - r * .7f, y - r); t.lineTo(x + r, y); t.lineTo(x - r * .7f, y + r); t.close(); c.drawPath(t, p);
        }
    }
    private String name(Uri u) {
        String n = null;
        if ("content".equals(u.getScheme())) try (android.database.Cursor c = getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) { if (c != null && c.moveToFirst()) n = c.getString(0); } catch (RuntimeException e) { }
        if (n == null) n = String.valueOf(u.getLastPathSegment());
        return n.substring(n.lastIndexOf('/') + 1);
    }
    /** Not much bigger than the screen, and upright */
    private Bitmap picture(Uri u) {
        try {
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            try (InputStream i = getContentResolver().openInputStream(u)) { BitmapFactory.decodeStream(i, null, o); }
            if (o.outWidth <= 0) return null;
            int most = Math.max(getResources().getDisplayMetrics().widthPixels, getResources().getDisplayMetrics().heightPixels), q = 1;
            while (Math.max(o.outWidth, o.outHeight) / (q * 2) >= most) q *= 2;
            o.inJustDecodeBounds = false; o.inSampleSize = q;
            Bitmap b; int turn = 0;
            try (InputStream i = getContentResolver().openInputStream(u)) { b = BitmapFactory.decodeStream(i, null, o); }
            if (b != null && "image/jpeg".equals(o.outMimeType)) try (InputStream i = getContentResolver().openInputStream(u)) { int x = new ExifInterface(i).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1); turn = x == 6 ? 90 : x == 3 ? 180 : x == 8 ? 270 : 0; }
            if (b == null || turn == 0) return b;
            Matrix m = new Matrix(); m.postRotate(turn);
            return Bitmap.createBitmap(b, 0, 0, b.getWidth(), b.getHeight(), m, true);
        } catch (IOException | RuntimeException | OutOfMemoryError e) { android.util.Log.w("tinydroid", "show: " + e); return null; }
    }
}
