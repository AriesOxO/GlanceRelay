import java.awt.image.BufferedImage;
import java.io.File;
import javax.imageio.ImageIO;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.common.HybridBinarizer;

public class QrSmoke {
    public static void main(String[] args) throws Exception {
        BufferedImage image = ImageIO.read(new File(args[0]));
        int[] pixels = image.getRGB(0, 0, image.getWidth(), image.getHeight(), null, 0, image.getWidth());
        String text = new MultiFormatReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(image.getWidth(), image.getHeight(), pixels)))).getText();
        if (!(text.startsWith("pulsedesk://pair?data=") || text.startsWith("{") && text.contains("\"protocol\":1") && text.contains("\"serverId\"")) || text.length() < 200) throw new IllegalStateException("配对二维码解码失败");
        System.out.println("通过：电脑二维码可由手机所用的扫码引擎正确解码。");
    }
}
