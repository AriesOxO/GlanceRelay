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
        float density = getResources().getDisplayMetrics().density;
        android.util.DisplayMetrics display = getResources().getDisplayMetrics();
        int pad = Math.round(16 * density);
        int width = Math.min((int)(display.widthPixels * .86), Math.round(540 * density));
        int height = Math.min((int)(display.heightPixels * .82), Math.round(284 * density));
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
        getWindow().setDimAmount(.68f);
        FrameLayout panel = new FrameLayout(this);
        android.graphics.drawable.GradientDrawable background = new android.graphics.drawable.GradientDrawable();
        background.setColor(0xff101d2c);
        background.setCornerRadius(20 * density);
        background.setStroke(Math.max(1, (int)density), 0xff30475f);
        panel.setBackground(background);
        int side = Math.min(height - 2 * pad, (int)(width * .46));
        FrameLayout viewfinder = new FrameLayout(this);
        viewfinder.setClipChildren(true);
        FrameLayout.LayoutParams box = new FrameLayout.LayoutParams(side, side, Gravity.LEFT | Gravity.CENTER_VERTICAL);
        box.leftMargin = pad;
        panel.addView(viewfinder, box);
        SurfaceView preview = new SurfaceView(this);
        preview.getHolder().addCallback(this);
        viewfinder.addView(preview, new FrameLayout.LayoutParams(-1, -1));
        View frame = new View(this) {
            @Override protected void onDraw(android.graphics.Canvas canvas) {
                android.graphics.Paint paint = new android.graphics.Paint(1);
                paint.setColor(0xff54e3be);
                paint.setStrokeWidth(3 * density);
                paint.setStrokeCap(android.graphics.Paint.Cap.ROUND);
                float edge = 8 * density, length = getWidth() * .13f;
                for (int i = 0; i < 4; i++) {
                    canvas.drawLine(edge, edge, edge + length, edge, paint);
                    canvas.drawLine(edge, edge, edge, edge + length, paint);
                    canvas.rotate(90, getWidth()/2f, getHeight()/2f);
                }
            }
        };
        viewfinder.addView(frame, new FrameLayout.LayoutParams(-1,-1));
        android.widget.ScrollView scroll = new android.widget.ScrollView(this);
        FrameLayout.LayoutParams area = new FrameLayout.LayoutParams(-1,-1);
        area.setMargins(side + 2 * pad, pad, pad, pad);
        panel.addView(scroll, area);
        android.widget.LinearLayout column = new android.widget.LinearLayout(this);
        column.setOrientation(android.widget.LinearLayout.VERTICAL);
        scroll.addView(column);
        TextView title = new TextView(this);
        title.setText("扫码连接电脑");
        title.setTextSize(20);
        title.setTextColor(Color.WHITE);
        column.addView(title);
        hint = new TextView(this);
        hint.setText("右键点击电脑托盘中的屏脉图标，选择「配对手机」，将二维码对准左侧取景框。");
        hint.setTextColor(0xffbbccdf);
        hint.setTextSize(14);
        hint.setPadding(0,pad,0,pad);
        column.addView(hint);
        Button cancel = new Button(this);
        cancel.setText("取消");
        cancel.setTextColor(0xff54e3be);
        cancel.setOnClickListener(v -> finish());
        column.addView(cancel, new android.widget.LinearLayout.LayoutParams(-1, Math.round(48*density)));
        setContentView(panel);
        getWindow().setLayout(width, height);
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
