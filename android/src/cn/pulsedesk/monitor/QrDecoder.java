package cn.pulsedesk.monitor;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.common.GlobalHistogramBinarizer;
import com.google.zxing.LuminanceSource;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.NotFoundException;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.decoder.Decoder;
import java.util.Collections;
import java.util.EnumMap;
import java.util.Map;

// 与相机生命周期分开，使低对比、旋转和偏离中心的画面可以独立验证。
final class QrDecoder {
    private final MultiFormatReader reader = new MultiFormatReader();
    private final Map<DecodeHintType,Object> hints = new EnumMap<>(DecodeHintType.class);
    QrDecoder() {
        hints.put(DecodeHintType.POSSIBLE_FORMATS, Collections.singletonList(BarcodeFormat.QR_CODE));
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE); reader.setHints(hints);
    }
    String decode(byte[] data, int width, int height) throws ReaderException {
        if (width <= 0 || height <= 0 || (long) width * height > data.length) throw NotFoundException.getNotFoundInstance();
        int side = Math.min(width, height);
        int focusedSide=Math.max(1,side*4/5);
        LuminanceSource[] sources = {
            new PlanarYUVLuminanceSource(data, width, height, (width-side)/2, (height-side)/2, side, side, false),
            new PlanarYUVLuminanceSource(data,width,height,(width-focusedSide)/2,(height-focusedSide)/2,focusedSide,focusedSide,false),
            new PlanarYUVLuminanceSource(data, width, height, 0, 0, width, height, false)
        };
        BinaryBitmap[] bitmaps=new BinaryBitmap[sources.length*2];int index=0;
        for(LuminanceSource source:sources)for(int inverted=0;inverted<2;inverted++)bitmaps[index++]=new BinaryBitmap(new HybridBinarizer(inverted==0?source:source.invert()));
        for (BinaryBitmap bitmap:bitmaps) {
            try { return reader.decodeWithState(bitmap).getText(); }
            catch (ReaderException ignored) { } finally { reader.reset(); }
        }
        for (int inverted = 0; inverted < 2; inverted++) {
            try { return reader.decodeWithState(new BinaryBitmap(new GlobalHistogramBinarizer(inverted == 0 ? sources[2] : sources[2].invert()))).getText(); }
            catch (ReaderException ignored) { } finally { reader.reset(); }
        }
        Map<DecodeHintType,Object> pure=new EnumMap<>(hints);pure.put(DecodeHintType.PURE_BARCODE,Boolean.TRUE);
        for(BinaryBitmap bitmap:bitmaps){
            try{return reader.decode(bitmap,pure).getText();}
            catch(ReaderException ignored){}finally{reader.setHints(hints);}
        }
        for(BinaryBitmap bitmap:bitmaps){try{return raster(bitmap);}catch(ReaderException ignored){}}
        throw NotFoundException.getNotFoundInstance();
    }
    private String raster(BinaryBitmap bitmap) throws ReaderException {
        BitMatrix source=bitmap.getBlackMatrix();int[] box=source.getEnclosingRectangle();
        if(box==null||box[2]<21||box[3]<21||Math.abs(box[2]-box[3])>Math.max(box[2],box[3])*.08)throw NotFoundException.getNotFoundInstance();
        int x=box[0],y=box[1],changes=0;boolean black=true;
        while(x<box[0]+box[2]&&y<box[1]+box[3]){if(source.get(x,y)!=black){black=!black;if(++changes==5)break;}x++;y++;}
        if(changes!=5||x==box[0])throw NotFoundException.getNotFoundInstance();
        double module=(x-box[0])/7.0;int estimated=(int)Math.round((box[2]/module-17)/4);
        for(int version=Math.max(1,estimated-1);version<=Math.min(40,estimated+1);version++){
            int size=17+4*version;BitMatrix grid=new BitMatrix(size);
            for(int row=0;row<size;row++)for(int column=0;column<size;column++)if(source.get(box[0]+Math.min(box[2]-1,(int)((column+.5)*box[2]/size)),box[1]+Math.min(box[3]-1,(int)((row+.5)*box[3]/size))))grid.set(column,row);
            for(int rotation=0;rotation<4;rotation++){
                try{return new Decoder().decode(grid,hints).getText();}catch(ReaderException ignored){}
                BitMatrix rotated=new BitMatrix(size);for(int row=0;row<size;row++)for(int column=0;column<size;column++)if(grid.get(column,row))rotated.set(size-1-row,column);grid=rotated;
            }
        }
        throw NotFoundException.getNotFoundInstance();
    }
}
