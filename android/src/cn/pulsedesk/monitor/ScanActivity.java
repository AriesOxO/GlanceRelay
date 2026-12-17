package cn.pulsedesk.monitor;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;

import android.os.Bundle;
import android.view.Gravity;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import java.util.Collections;
import java.util.EnumMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicBoolean;

@SuppressWarnings("deprecation")
public class ScanActivity extends Activity implements SurfaceHolder.Callback {
    private android.hardware.Camera camera;
    private final ExecutorService decoder = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private boolean finished;
    private int frames;
    private TextView hint;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        FrameLayout layout = new FrameLayout(this); layout.setBackgroundColor(Color.BLACK);
        SurfaceView preview = new SurfaceView(this); preview.getHolder().addCallback(this); layout.addView(preview, new FrameLayout.LayoutParams(-1, -1));
        hint = new TextView(this); hint.setText("将电脑配对面板上的二维码放入画面中"); hint.setTextColor(Color.WHITE); hint.setTextSize(18); hint.setGravity(Gravity.CENTER); hint.setBackgroundColor(0xaa0b111b);
        FrameLayout.LayoutParams text = new FrameLayout.LayoutParams(-1, 64, Gravity.BOTTOM); layout.addView(hint, text);
        Button cancel = new Button(this); cancel.setText("取消"); cancel.setOnClickListener(v -> finish());
        FrameLayout.LayoutParams button = new FrameLayout.LayoutParams(160, 64, Gravity.TOP | Gravity.RIGHT); layout.addView(cancel, button);
        ScreenInsets.install(this, layout);
    }
    @Override public void surfaceCreated(SurfaceHolder holder) {
        try {
            camera = android.hardware.Camera.open();
            android.hardware.Camera.Parameters parameters = camera.getParameters();
            android.hardware.Camera.Size selected = parameters.getSupportedPreviewSizes().stream().min((a, b) -> Integer.compare(Math.abs(a.width - 640) + Math.abs(a.height - 480), Math.abs(b.width - 640) + Math.abs(b.height - 480))).get();
            parameters.setPreviewSize(selected.width, selected.height);
            if (parameters.getSupportedFocusModes().contains(android.hardware.Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) parameters.setFocusMode(android.hardware.Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            camera.setParameters(parameters); camera.setPreviewDisplay(holder);
            camera.setPreviewCallback((data, owner) -> {
                if (finished || ++frames % 5 != 0 || !busy.compareAndSet(false, true)) return;
                android.hardware.Camera.Size size = owner.getParameters().getPreviewSize(); byte[] copy = data.clone();
                decoder.execute(() -> {
                    try {
                        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class); hints.put(DecodeHintType.POSSIBLE_FORMATS, Collections.singletonList(BarcodeFormat.QR_CODE)); hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
                        MultiFormatReader reader = new MultiFormatReader(); reader.setHints(hints);
                        String value = reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(new PlanarYUVLuminanceSource(copy, size.width, size.height, 0, 0, size.width, size.height, false)))).getText();
                        if (value.startsWith("pulsedesk://pair?data=") || value.startsWith("https://") && value.contains("#pair=")) runOnUiThread(() -> { if (!finished) { finished = true; setResult(RESULT_OK, new Intent().putExtra("pairing", value)); finish(); } });
                        else runOnUiThread(() -> hint.setText("这不是屏脉配对二维码"));
                    } catch (Exception ignored) { } finally { busy.set(false); }
                });
            });
            camera.startPreview();
            android.util.Log.i("PulseDesk", "扫码相机预览已启动");
        } catch (Exception e) { Toast.makeText(this, "相机无法启动，请改用粘贴配对信息", Toast.LENGTH_LONG).show(); finish(); }
    }
    @Override public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) { }
    @Override public void surfaceDestroyed(SurfaceHolder holder) { release(); }
    @Override protected void onPause() { release(); super.onPause(); }
    @Override protected void onDestroy() { finished = true; release(); decoder.shutdownNow(); super.onDestroy(); }
    private void release() { if (camera != null) { camera.setPreviewCallback(null); camera.stopPreview(); camera.release(); camera = null; } }
}
