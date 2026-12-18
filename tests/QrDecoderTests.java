package cn.pulsedesk.monitor;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.EncodeHintType;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;
import java.util.Arrays;
import java.util.Collections;

public final class QrDecoderTests {
    public static void main(String[] args) throws Exception {
        System.setOut(new java.io.PrintStream(System.out,true,"UTF-8"));
        String value="{\"protocol\":1,\"serverId\":\"qr-fixture\",\"name\":\"扫码验收电脑\",\"token\":\"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=\"}";
        BitMatrix qr=new QRCodeWriter().encode(value,BarcodeFormat.QR_CODE,300,300,Collections.singletonMap(EncodeHintType.CHARACTER_SET,"UTF-8"));
        for(int mode=0;mode<5;mode++) {
            int width=mode==4?960:500,height=500,left=mode==4?20:100,top=100; byte[] frame=new byte[width*height];Arrays.fill(frame,(byte)(mode==2?20:230));
            for(int y=0;y<300;y++)for(int x=0;x<300;x++){
                boolean dark=mode==1?qr.get(y,299-x):qr.get(x,y);int color=mode==2?(dark?230:20):mode==3?(dark?95:165):(dark?20:230);
                if(mode==3)color+=x/20;frame[(top+y)*width+left+x]=(byte)color;
            }
            java.awt.image.BufferedImage image=new java.awt.image.BufferedImage(width,height,java.awt.image.BufferedImage.TYPE_INT_RGB);
            for(int y=0;y<height;y++)for(int x=0;x<width;x++){int color=frame[y*width+x]&255;image.setRGB(x,y,(color<<16)|(color<<8)|color);}
            javax.imageio.ImageIO.write(image,"png",new java.io.File("artifacts/qr-decoder-"+mode+".png"));
            String decoded=new QrDecoder().decode(frame,width,height); if(!value.equals(decoded))throw new AssertionError("扫码内容不匹配");
            System.out.println("通过："+new String[]{"清晰二维码","旋转二维码","反色二维码","低对比与光照渐变","偏离中心的完整二维码"}[mode]);
        }
        boolean rejected=false;try{new QrDecoder().decode(new byte[500*500],500,500);}catch(com.google.zxing.ReaderException expected){rejected=true;}
        if(!rejected)throw new AssertionError("空白画面被错误接受");System.out.println("通过：空白画面不会被识别为配对信息");
    }
}
