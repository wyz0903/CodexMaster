package local.codexmaster.mobile;
import android.content.*;
import org.json.*;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.*;
import javax.net.ssl.*;
import java.util.regex.*;

final class Transport {
    static final Pattern JOIN=Pattern.compile("^https://((?:\\d{1,3}\\.){3}\\d{1,3}):(\\d{1,5})/#join=([A-Za-z0-9_-]{43})\\.([a-f0-9]{64})$");
    private static final Pattern HASH=Pattern.compile("[a-f0-9]{64}");
    private static final Pattern METHOD=Pattern.compile("pair|check|list|history|send|unlink|catalog|choose|usage|models|configure|new");
    static SharedPreferences prefs(Context c){return c.getSharedPreferences("cm",Context.MODE_PRIVATE);}
    static JSONObject error(String message,String code){
        try{return new JSONObject().put("error",message).put("code",code);}
        catch(Exception e){throw new IllegalStateException(e);}
    }
    static String[] parse(String raw)throws Exception {
        Matcher m=JOIN.matcher(raw.trim());
        if(!m.matches()) throw new IllegalArgumentException();
        String host=m.group(1);
        int port=Integer.parseInt(m.group(2));
        InetAddress addr=InetAddress.getByName(host);
        if(!addr.isSiteLocalAddress()||!host.equals(addr.getHostAddress())||port<=0||port>65535)throw new IllegalArgumentException();
        return new String[]{"https://"+host+":"+port,m.group(4),m.group(3)};
    }
    static JSONObject api(Context context,String path,JSONObject body)throws Exception{
        SharedPreferences s=prefs(context);
        String url=s.getString("url",""),key=s.getString("key",""),pin=s.getString("pin","");
        JSONObject result;
        try{result=post(url,pin,key,path,body);}
        catch(IOException error){
            // Never retry an outbound message, permission change or creation.
            if(!("list".equals(path)||"history".equals(path))||!discover(s,url,key))throw error;
            result=post(s.getString("url",""),s.getString("pin",""),key,path,body);
        }
        String received=result.optString("publicPin");
        if("list".equals(path)&&HASH.matcher(received).matches())synchronized(Transport.class){
            if(key.equals(s.getString("key",""))&&!received.equals(s.getString("publicPin","")))
                s.edit().putString("publicPin",received).apply();
        }
        return result;
    }
    private static final java.util.concurrent.atomic.AtomicBoolean searching=new java.util.concurrent.atomic.AtomicBoolean();
    private static volatile long nextTry=System.nanoTime();
    private static boolean discover(SharedPreferences s,String oldUrl,String key){
        String publicPin=s.getString("publicPin","");
        if(key.isEmpty()||!HASH.matcher(publicPin).matches()||System.nanoTime()<nextTry||!searching.compareAndSet(false,true))return false;
        nextTry=System.nanoTime()+12000000000L;
        try(DatagramSocket socket=new DatagramSocket(37423)){
            int port=new URL(oldUrl).getPort();
            long end=System.nanoTime()+3400000000L;
            for(int i=0;i<12&&System.nanoTime()<end;i++){
                socket.setSoTimeout(Math.max(1,(int)((end-System.nanoTime())/1000000L)));
                DatagramPacket packet=new DatagramPacket(new byte[96],96);
                socket.receive(packet);
                String hint=new String(packet.getData(),0,packet.getLength(),StandardCharsets.US_ASCII);
                InetAddress addr=packet.getAddress();
                if(!hint.equals("CodexMaster/1 "+port)||!(addr instanceof Inet4Address)||!addr.isSiteLocalAddress())continue;
                String candidate="https://"+addr.getHostAddress()+":"+port;
                try{
                    // This untrusted beacon is only an address hint. Check the paired
                    // key and IP SAN in the TLS handshake before sending credentials.
                    String trusted="spki:"+publicPin;
                    JSONObject test=post(candidate,trusted,key,"list",new JSONObject());
                    if(!test.has("threads")||!publicPin.equals(test.optString("publicPin")))continue;
                    synchronized(Transport.class){
                        if(!key.equals(s.getString("key",""))||!oldUrl.equals(s.getString("url","")))return false;
                        return s.edit().putString("url",candidate).putString("pin",trusted).commit();
                    }
                }catch(Exception ignored){}
                break;
            }
        }catch(Exception ignored){}finally{searching.set(false);}
        return false;
    }
    // Use the QR certificate pin by default. After relocation, also support the trusted key
    // learned over that verified connection. Retain the platform's IP SAN checks.
    private static String activePin;
    private static SSLSocketFactory sockets;
    private static synchronized SSLSocketFactory socketFactory(String pin)throws Exception{
        if(sockets!=null&&pin.equals(activePin))return sockets;
        final boolean useKey=pin.startsWith("spki:");
        final String fingerprint=useKey?pin.substring(5):pin;
        if(!HASH.matcher(fingerprint).matches())throw new IOException();
        final byte[] expected=new byte[32];
        for(int i=0;i<32;i++)expected[i]=(byte)Integer.parseInt(fingerprint.substring(2*i,2*i+2),16);
        SSLContext tls=SSLContext.getInstance("TLS");
        tls.init(null,new TrustManager[]{new X509TrustManager(){
            public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
            public void checkClientTrusted(X509Certificate[] a,String b)throws CertificateException{throw new CertificateException();}
            public void checkServerTrusted(X509Certificate[] chain,String b)throws CertificateException{
                if(chain==null||chain.length==0)throw new CertificateException();
                chain[0].checkValidity();
                try {
                    byte[] actual=MessageDigest.getInstance("SHA-256").digest(useKey?chain[0].getPublicKey().getEncoded():chain[0].getEncoded());
                    if(!MessageDigest.isEqual(expected,actual))throw new CertificateException("pin mismatch");
                }catch(NoSuchAlgorithmException e){throw new CertificateException(e);}
            }
        }},null);
        sockets=tls.getSocketFactory();
        activePin=pin;
        return sockets;
    }
    static JSONObject post(String url,String pin,String key,String path,JSONObject body)throws Exception{
        if(!METHOD.matcher(path).matches())throw new IOException();
        SSLSocketFactory factory=socketFactory(pin);
        HttpsURLConnection c=(HttpsURLConnection)new URL(url+"/api/"+path).openConnection(Proxy.NO_PROXY);
        try{
            c.setSSLSocketFactory(factory);c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(5500);c.setReadTimeout(20000);c.setRequestMethod("POST");c.setDoOutput(true);
            c.setRequestProperty("Content-Type","application/json");c.setRequestProperty("X-CM","1");
            if(!key.isEmpty())c.setRequestProperty("Authorization","Bearer "+key);
            byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);c.setFixedLengthStreamingMode(bytes.length);
            try(OutputStream out=c.getOutputStream()){out.write(bytes);}
            int status=c.getResponseCode();
            try(InputStream in=status==200?c.getInputStream():c.getErrorStream()){
                if(in==null)throw new IOException();
                ByteArrayOutputStream out=new ByteArrayOutputStream();
                byte[] buf=new byte[8192];int n;
                while((n=in.read(buf))!=-1){if(out.size()+n>16*1024*1024)throw new IOException();out.write(buf,0,n);}
                return new JSONObject(out.toString("UTF-8"));
            }
        }finally{c.disconnect();}
    }
}
