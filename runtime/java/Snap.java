package tinydroid;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.Gravity;
import android.widget.*;
import java.io.OutputStream;

import static tinydroid.Sys.tr;

/** A photo for an app that asks with MediaStore.ACTION_IMAGE_CAPTURE: what the camera at the back sees, and one button. The photo goes where the app wants it, or comes back small. */
public final class Snap extends Activity implements Cam.Eye {
    private ImageView view; private boolean shoot;
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        setResult(RESULT_CANCELED);
        FrameLayout f = new FrameLayout(this);
        f.setBackgroundColor(0xff000000);
        f.addView(view = new ImageView(this), new FrameLayout.LayoutParams(-1, -1));
        Button x = new Button(this);
        x.setText(tr("Take photo"));
        x.setOnClickListener(v -> { shoot = true; x.setEnabled(false); ask(); });
        float d = getResources().getDisplayMetrics().density;
        FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        p.bottomMargin = (int) (24 * d);
        f.addView(x, p);
        setContentView(f);
    }
    private void ask() { int[] s = Cam.SIZES[shoot ? 0 : 1]; Cam.want(this, s[0], s[1]); }
    @Override protected void onResume() { super.onResume(); Cam.own(this, 0); ask(); }
    @Override protected void onPause() { super.onPause(); Cam.drop(this); }
    public void frame(int w, int h) {
        int[] s = Cam.SIZES[shoot ? 0 : 1];
        Bitmap b = w == s[0] && h == s[1] ? Cam.picture(w, h, Cam.how(0, Sys.display()[4])) : null;
        if (b == null) return;
        view.setImageBitmap(b);
        if (!shoot) return;
        Uri to = getIntent().getParcelableExtra(MediaStore.EXTRA_OUTPUT);
        try {
            if (to != null) { try (OutputStream o = getContentResolver().openOutputStream(to)) { b.compress(Bitmap.CompressFormat.JPEG, 92, o); } setResult(RESULT_OK); }
            // without a place for it the app gets a small one, as from the camera of a phone
            else { float k = 256f / Math.max(b.getWidth(), b.getHeight()); setResult(RESULT_OK, new Intent("inline-data").putExtra("data", Bitmap.createScaledBitmap(b, Math.round(b.getWidth() * k), Math.round(b.getHeight() * k), true))); }
        } catch (java.io.IOException | RuntimeException e) { android.util.Log.w("tinydroid", "the photo could not be written to " + to, e); }
        finish();
    }
    public void lost(boolean taken) { finish(); }
}
