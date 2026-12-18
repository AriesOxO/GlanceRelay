package cn.pulsedesk.monitor;
import java.awt.image.BufferedImage;
import java.io.File;
import javax.imageio.ImageIO;
public final class QrImageProbe {
    public static void main(String[] args) throws Exception {
        System.setOut(new java.io.PrintStream(System.out,true,"UTF-8"));BufferedImage image=ImageIO.read(new File(args[0]));
        for(int size:new int[]{256,320,420}){byte[] frame=new byte[size*size];for(int y=0;y<size;y++)for(int x=0;x<size;x++){int pixel=image.getRGB(x*image.getWidth()/size,y*image.getHeight()/size);frame[y*size+x]=(byte)(((pixel>>16&255)+2*(pixel>>8&255)+(pixel&255))/4);}
            String value=new QrDecoder().decode(frame,size,size);if(!value.startsWith("{")||!value.contains("\"protocol\":1")||!value.contains("\"serverId\""))throw new AssertionError("实际二维码内容无效");
            System.out.println("通过：实际电脑二维码缩放为 "+size+" px 后可由手机生产解码器识别");}
    }
}
