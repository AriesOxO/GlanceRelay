package cn.pulsedesk.monitor;

import android.app.Activity;
import android.os.Build;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;

final class ScreenInsets {
    static void install(Activity activity, View content) {
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams attributes = activity.getWindow().getAttributes();
            attributes.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            activity.getWindow().setAttributes(attributes);
        }
        // 背景铺满物理屏幕，网页与扫码控件共享安全区域。
        FrameLayout frame = new FrameLayout(activity);
        frame.setBackgroundColor(0xff000000);
        frame.addView(content, new FrameLayout.LayoutParams(-1, -1));
        frame.setOnApplyWindowInsetsListener((view, insets) -> {
            int left = 0, top = 0, right = 0, bottom = 0;
            if (Build.VERSION.SDK_INT >= 28 && insets.getDisplayCutout() != null) {
                left = insets.getDisplayCutout().getSafeInsetLeft();
                top = insets.getDisplayCutout().getSafeInsetTop();
                right = insets.getDisplayCutout().getSafeInsetRight();
                bottom = insets.getDisplayCutout().getSafeInsetBottom();
            }
            if (content instanceof android.webkit.WebView && Build.VERSION.SDK_INT >= 28) {
                // 逐个保留缺口的物理边界，避免把两个缺口之间的可用区域一起舍弃。
                org.json.JSONArray cuts = new org.json.JSONArray();
                if (insets.getDisplayCutout() != null) {
                    for (android.graphics.Rect rect : insets.getDisplayCutout().getBoundingRects()) {
                        if (!rect.isEmpty()) cuts.put(new org.json.JSONArray().put(rect.left).put(rect.top).put(rect.right).put(rect.bottom));
                    }
                }
                int[] margins = new int[4];
                if (Build.VERSION.SDK_INT >= 30 && insets.getDisplayCutout() != null) {
                    android.graphics.Insets waterfall = insets.getDisplayCutout().getWaterfallInsets();
                    margins = new int[]{waterfall.left, waterfall.top, waterfall.right, waterfall.bottom};
                }
                if (Build.VERSION.SDK_INT >= 31) {
                    for (int i = 0; i < 4; i++) {
                        android.view.RoundedCorner corner = insets.getRoundedCorner(i);
                        if (corner == null) continue;
                        int edge = (int)Math.ceil(corner.getRadius() * (1 - Math.sqrt(.5)));
                        margins[i] = Math.max(margins[i], edge);
                        margins[(i+1)%4] = Math.max(margins[(i+1)%4], edge);
                    }
                }
                org.json.JSONArray data = new org.json.JSONArray().put(left).put(top).put(right).put(bottom).put(cuts);
                for (int value : margins) data.put(value);
                frame.setPadding(0, 0, 0, 0);
                ((MainActivity)activity).setSafeEdges(data.toString());
                return insets;
            }
            frame.setPadding(left, top, right, bottom);
            return insets;
        });
        activity.setContentView(frame);
        frame.requestApplyInsets();
    }
}
