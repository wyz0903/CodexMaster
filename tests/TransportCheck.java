package local.codexmaster.mobile;
import com.google.zxing.*;
import com.google.zxing.qrcode.QRCodeReader;
import com.google.zxing.common.HybridBinarizer;
import java.awt.image.BufferedImage;
import java.io.File;
import java.util.regex.Matcher;
import javax.imageio.ImageIO;
import org.json.*;
import javax.net.ssl.SSLException;
import java.util.UUID;

public class TransportCheck {
    static void check(boolean ok,String reason){if(!ok)throw new AssertionError(reason);}
    public static void main(String[] args)throws Exception{
        BufferedImage i=ImageIO.read(new File(args[0]));
        int w=i.getWidth(),h=i.getHeight();
        int[] pixels=i.getRGB(0,0,w,h,null,0,w);
        // NV21 also carries chroma bytes after the luminance plane.
        byte[] y=new byte[pixels.length*3/2];
        for(int k=0;k<pixels.length;k++)y[k]=(byte)(pixels[k]>>8);
        PlanarYUVLuminanceSource src=new PlanarYUVLuminanceSource(y,w,h,0,0,w,h,false);
        String url=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(src))).getText();
        Matcher m=Transport.JOIN.matcher(url);
        check(m.matches()&&m.group(1).equals("127.0.0.1"),"QR mismatch");
        // The real application rejects non-LAN addresses. Only this test uses a loopback server.
        boolean rejected=false;
        try{Transport.parse(url);}catch(IllegalArgumentException ok){rejected=true;}
        check(rejected,"Public or loopback destination not rejected");
        check(Transport.parse(url.replace("127.0.0.1","192.168.1.100"))[1].equals(m.group(4)),"fingerprint");
        String host=url.substring(0,url.indexOf("/#")),pin=m.group(4);
        try{
            Transport.post(host,"0".repeat(64),"","list",new JSONObject());
            throw new AssertionError("Wrong pin trusted");
        }catch(SSLException expected){}
        JSONObject pair=Transport.post(host,pin,"","pair",new JSONObject().put("token",m.group(3)).put("label","Test"));
        JSONObject r=null;
        for(int t=0;t<20;t++){
            Thread.sleep(150);
            r=Transport.post(host,pin,"","check",new JSONObject().put("id",pair.getString("id")));
            if(r.has("key"))break;
        }
        String key=r.getString("key");
        JSONObject list=Transport.post(host,pin,key,"list",new JSONObject());
        String identity=r.getString("publicPin");
        check(identity.equals(list.getString("publicPin")),"key identity mismatch");
        check(Transport.post(host,"spki:"+identity,key,"list",new JSONObject()).has("threads"),"SPKI validation failed");
        try{
            Transport.post(host,"spki:"+"0".repeat(64),key,"list",new JSONObject());
            throw new AssertionError("Wrong public key trusted");
        }catch(SSLException expected){}
        String id=list.getJSONArray("threads").getJSONObject(0).getString("id");
        String text="  原文\n  你好 🏞️  \n\n";
        JSONObject msg=new JSONObject().put("thread",id).put("id",UUID.randomUUID().toString()).put("text",text);
        check(Transport.post(host,pin,key,"send",msg).getString("state").equals("queued"),"not queued");
        JSONObject result=Transport.post(host,pin,key,"history",new JSONObject().put("thread",id));
        check(result.getJSONArray("queue").getJSONObject(0).getString("text").equals(text),"text corruption");
        System.out.println("QR decode, TLS leaf + public key validation, pair, round-trip: passed.");
    }
}
