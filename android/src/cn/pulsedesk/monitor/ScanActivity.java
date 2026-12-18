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
import com.google.zxing.LuminanceSource;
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
    private volatile boolean finished;
    private int frames;
    private TextView hint;
    private SurfaceView preview;
    private final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
    private final MultiFormatReader reader = new MultiFormatReader();
    private android.media.ToneGenerator successTone;
    private volatile boolean previewActive;
    private long lastFailure;
    private int displayOrientation;
    private boolean focusing;
    private View focusMarker;
    private final Runnable scanTimeout = () -> {
        if (!finished && previewActive) failure("尚未识别到二维码。请放大电脑上的二维码，避免反光，让完整二维码进入取景框。点击画面或「重新对焦」后再试。");
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, Collections.singletonList(BarcodeFormat.QR_CODE));
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        reader.setHints(hints);
        try { successTone = new android.media.ToneGenerator(android.media.AudioManager.STREAM_NOTIFICATION, 80); }
        catch (RuntimeException ignored) { }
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
        preview = new SurfaceView(this);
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
        focusMarker = new View(this);
        focusMarker.setVisibility(View.INVISIBLE);
        viewfinder.addView(focusMarker, new FrameLayout.LayoutParams(Math.round(48*density), Math.round(48*density)));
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
        hint.setText("在 Windows 托盘或 Mac 菜单栏选择「配对手机」，将二维码对准取景框。点击画面可重新对焦。");
        hint.setTextColor(0xffbbccdf);
        hint.setTextSize(14);
        hint.setPadding(0,pad,0,pad);
        column.addView(hint);
        Button focus = new Button(this);
        focus.setText("重新对焦");
        focus.setTextColor(0xff54e3be);
        focus.setOnClickListener(v -> focus(preview.getWidth()/2f, preview.getHeight()/2f));
        column.addView(focus, new android.widget.LinearLayout.LayoutParams(-1, Math.round(48*density)));
        Button cancel = new Button(this);
        cancel.setText("取消");
        cancel.setTextColor(0xff54e3be);
        cancel.setOnClickListener(v -> finish());
        column.addView(cancel, new android.widget.LinearLayout.LayoutParams(-1, Math.round(48*density)));
        setContentView(panel);
        getWindow().setLayout(width, height);
        preview.setOnTouchListener((v, event) -> {
            if (event.getAction() == android.view.MotionEvent.ACTION_UP) { v.performClick(); focus(event.getX(), event.getY()); }
            return true;
        });
    }

    @Override public void surfaceCreated(SurfaceHolder holder) {
        startCamera(holder);
    }
    private void startCamera(SurfaceHolder holder) {
        if (camera != null || finished) return;
        try {
            int index = 0;
            android.hardware.Camera.CameraInfo info = new android.hardware.Camera.CameraInfo();
            for (int i = 0; i < android.hardware.Camera.getNumberOfCameras(); i++) {
                android.hardware.Camera.getCameraInfo(i, info);
                if (info.facing == android.hardware.Camera.CameraInfo.CAMERA_FACING_BACK) { index = i; break; }
            }
            camera = android.hardware.Camera.open(index);
            android.hardware.Camera.getCameraInfo(index, info);
            android.hardware.Camera.Parameters parameters = camera.getParameters();
            android.hardware.Camera.Size selected = parameters.getSupportedPreviewSizes().stream().min((a, b) -> Integer.compare(Math.abs(a.width - 1280) + Math.abs(a.height - 720), Math.abs(b.width - 1280) + Math.abs(b.height - 720))).get();
            parameters.setPreviewSize(selected.width, selected.height);
            java.util.List<String> modes = parameters.getSupportedFocusModes();
            if (modes != null && modes.contains(android.hardware.Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) parameters.setFocusMode(android.hardware.Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            else if (modes != null && modes.contains(android.hardware.Camera.Parameters.FOCUS_MODE_AUTO)) parameters.setFocusMode(android.hardware.Camera.Parameters.FOCUS_MODE_AUTO);
            camera.setParameters(parameters); camera.setPreviewDisplay(holder);
            int degrees = getWindowManager().getDefaultDisplay().getRotation() * 90;
            int orientation = info.facing == android.hardware.Camera.CameraInfo.CAMERA_FACING_FRONT
                ? (360 - (info.orientation + degrees) % 360) % 360 : (info.orientation - degrees + 360) % 360;
            displayOrientation = orientation;
            camera.setDisplayOrientation(orientation);
            int pictureWidth = orientation % 180 == 0 ? selected.width : selected.height;
            int pictureHeight = orientation % 180 == 0 ? selected.height : selected.width;
            preview.post(() -> {
                View parent = (View) preview.getParent();
                float scale = Math.max((float)parent.getWidth() / pictureWidth, (float)parent.getHeight() / pictureHeight);
                preview.setLayoutParams(new FrameLayout.LayoutParams(Math.round(pictureWidth * scale), Math.round(pictureHeight * scale), Gravity.CENTER));
            });
            camera.setPreviewCallback((data, owner) -> {
                if (finished || !previewActive || ++frames % 2 != 0 || !busy.compareAndSet(false, true)) return;
                android.hardware.Camera.Size size = owner.getParameters().getPreviewSize(); byte[] copy = data.clone();
                decoder.execute(() -> {
                    try {
                        String value = decode(copy, size.width, size.height);
                        try { PairingData.parse(value); }
                        catch (Exception invalid) { runOnUiThread(() -> { if (!finished && previewActive) failure("识别失败：这不是有效的屏脉配对二维码，请打开电脑端的「配对手机」。"); }); return; }
                        runOnUiThread(() -> {
                            if (finished || !previewActive) return;
                            finished = true;
                            main.removeCallbacksAndMessages(null);
                            hint.setText("扫码成功，正在连接电脑…");
                            tone(android.media.ToneGenerator.TONE_PROP_BEEP, 160);
                            setResult(RESULT_OK, new Intent().putExtra("pairing", value));
                            main.postDelayed(this::finish, 220);
                        });
                    } catch (Exception ignored) { } finally { busy.set(false); }
                });
            });
            camera.startPreview();
            previewActive = true;
            main.removeCallbacks(scanTimeout);
            main.postDelayed(scanTimeout, 6000);
            android.util.Log.i("PulseDesk", "扫码相机预览已启动");
        } catch (Exception e) { release(); finished = true; hint.setText("相机无法启动，请改用粘贴配对信息"); tone(android.media.ToneGenerator.TONE_PROP_NACK, 180); Toast.makeText(this, "相机无法启动，请改用粘贴配对信息", Toast.LENGTH_LONG).show(); main.postDelayed(this::finish, 1200); }
    }
    @Override public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) { }
    @Override public void surfaceDestroyed(SurfaceHolder holder) { release(); }
    @Override protected void onResume() { super.onResume(); if (preview != null && preview.getHolder().getSurface().isValid()) startCamera(preview.getHolder()); }
    @Override protected void onPause() { release(); super.onPause(); }
    @Override protected void onDestroy() { finished = true; main.removeCallbacksAndMessages(null); release(); decoder.shutdownNow(); if (successTone != null) successTone.release(); super.onDestroy(); }
    private String decode(byte[] data, int width, int height) throws Exception {
        int side = Math.min(width, height);
        LuminanceSource[] sources = {
            new PlanarYUVLuminanceSource(data, width, height, (width - side) / 2, (height - side) / 2, side, side, false),
            new PlanarYUVLuminanceSource(data, width, height, 0, 0, width, height, false),
        };
        for (LuminanceSource source : sources) {
            for (int inverted = 0; inverted < 2; inverted++) {
                try { return reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(inverted == 0 ? source : source.invert()))).getText(); }
                catch (com.google.zxing.ReaderException ignored) { }
                finally { reader.reset(); }
            }
        }
        throw com.google.zxing.NotFoundException.getNotFoundInstance();
    }
    private void focus(float x, float y) {
        if (camera == null || !previewActive || finished || focusing) return;
        final android.hardware.Camera target = camera;
        try {
            android.hardware.Camera.Parameters parameters = target.getParameters();
            java.util.List<String> modes = parameters.getSupportedFocusModes();
            if (modes == null || !modes.contains(android.hardware.Camera.Parameters.FOCUS_MODE_AUTO)) {
                hint.setText("此相机使用固定焦距，请调整手机与二维码的距离。"); return;
            }
            target.cancelAutoFocus();
            parameters.setFocusMode(android.hardware.Camera.Parameters.FOCUS_MODE_AUTO);
            float nx = 2 * x / preview.getWidth() - 1, ny = 2 * y / preview.getHeight() - 1;
            float sx = nx, sy = ny;
            if (displayOrientation == 90) { sx = ny; sy = -nx; }
            else if (displayOrientation == 180) { sx = -nx; sy = -ny; }
            else if (displayOrientation == 270) { sx = -ny; sy = nx; }
            int left = Math.max(-1000, Math.min(800, Math.round(sx * 1000) - 100));
            int top = Math.max(-1000, Math.min(800, Math.round(sy * 1000) - 100));
            java.util.List<android.hardware.Camera.Area> areas = Collections.singletonList(new android.hardware.Camera.Area(new android.graphics.Rect(left, top, left + 200, top + 200), 1000));
            if (parameters.getMaxNumFocusAreas() > 0) parameters.setFocusAreas(areas);
            if (parameters.getMaxNumMeteringAreas() > 0) parameters.setMeteringAreas(areas);
            target.setParameters(parameters);
            showFocus(x, y, 0xffffce70);
            focusing = true;
            hint.setText("正在对焦，请保持手机稳定…");
            target.autoFocus((success, owner) -> {
                if (finished || !previewActive || camera != owner) return;
                focusing = false;
                showFocus(x, y, success ? 0xff54e3be : 0xffff7589);
                if (success) hint.setText("对焦完成，请将完整二维码放入取景框。");
                else failure("未能清晰对焦，请调整距离或放大电脑二维码后重试。");
                main.postDelayed(() -> {
                    if (camera != target || !previewActive || finished || focusing) return;
                    focusMarker.setVisibility(View.INVISIBLE);
                    try {
                        android.hardware.Camera.Parameters current = target.getParameters();
                        if (modes.contains(android.hardware.Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) {
                            target.cancelAutoFocus(); current.setFocusMode(android.hardware.Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE); target.setParameters(current);
                        }
                    } catch (RuntimeException ignored) { }
                }, 1200);
            });
        } catch (RuntimeException ignored) { focusing = false; failure("对焦失败，请调整距离并重新点击画面。"); }
    }
    private void showFocus(float x, float y, int color) {
        android.graphics.drawable.GradientDrawable border = new android.graphics.drawable.GradientDrawable();
        border.setColor(Color.TRANSPARENT); border.setStroke(Math.round(2 * getResources().getDisplayMetrics().density), color);
        focusMarker.setBackground(border);
        View parent = (View) preview.getParent();
        focusMarker.setX(Math.max(0, Math.min(parent.getWidth() - focusMarker.getWidth(), x + preview.getLeft() - focusMarker.getWidth()/2f)));
        focusMarker.setY(Math.max(0, Math.min(parent.getHeight() - focusMarker.getHeight(), y + preview.getTop() - focusMarker.getHeight()/2f)));
        focusMarker.setVisibility(View.VISIBLE);
    }
    private void failure(String message) {
        hint.setText(message);
        long now = android.os.SystemClock.elapsedRealtime();
        if (now - lastFailure >= 2500) { lastFailure = now; tone(android.media.ToneGenerator.TONE_PROP_NACK, 180); }
    }
    private void tone(int type, int duration) { try { if (successTone != null) successTone.startTone(type, duration); } catch (RuntimeException ignored) { } }
    private void release() { previewActive = false; focusing = false; main.removeCallbacks(scanTimeout); if (focusMarker != null) focusMarker.setVisibility(View.INVISIBLE); if (camera != null) { try { camera.setPreviewCallback(null); camera.stopPreview(); } catch (RuntimeException ignored) { } camera.release(); camera = null; } }
}
