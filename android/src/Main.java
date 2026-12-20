package local.codexmaster.mobile;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.Manifest;
import java.util.*;
import java.io.*;
import java.util.concurrent.*;
import org.json.*;
import javax.net.ssl.SSLException;

public final class Main extends Activity {
    private WebView web;
    private android.widget.FrameLayout container;
    private boolean darkSystem(){
        return (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)==android.content.res.Configuration.UI_MODE_NIGHT_YES;
    }
    private void appearance(String mode, boolean dark){
        if(isDestroyed())return;
        getSharedPreferences("appearance",MODE_PRIVATE).edit().putString("mode",mode).apply();
        int bg=dark?0xff0f141d:0xfff4f6fa;
        container.setBackgroundColor(bg);
        web.setBackgroundColor(dark?0xff141923:0xffffffff);
        getWindow().getDecorView().setSystemUiVisibility(dark?0:(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR));
        getWindow().setStatusBarColor(bg);
        getWindow().setNavigationBarColor(bg);
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration c){
        super.onConfigurationChanged(c);
        web.evaluateJavascript("window.dispatchEvent(new Event('cm-system'))",null);
    }
    private final ExecutorService io=Executors.newFixedThreadPool(3);
    private String scanId,notifyId;
    private volatile String[] pending;
    private static final String HOST="client.codexmaster.invalid";
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        web=new WebView(this);
        container=new android.widget.FrameLayout(this);
        container.addView(web,new android.widget.FrameLayout.LayoutParams(-1,-1));
        String mode=getSharedPreferences("appearance",MODE_PRIVATE).getString("mode","system");
        appearance(mode,"dark".equals(mode)||("system".equals(mode)&&darkSystem()));
        if(Build.VERSION.SDK_INT>=35){
            container.setOnApplyWindowInsetsListener((v,i)->{
                android.graphics.Insets a=i.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(a.left,a.top,a.right,a.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(container);
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setAllowContentAccess(false);settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest request){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                Uri u=r.getUrl();
                String f=u.getPath();
                if("https".equals(u.getScheme())&&HOST.equals(u.getAuthority())&&f!=null&&f.matches("/(index\\.html|(main|chunk|markdown|katex|syntax|theme)\\.js|main\\.css|math\\.css|icon(192)?\\.png|app\\.webmanifest)")){
                    String mime=f.endsWith("html")?"text/html":f.endsWith("js")?"application/javascript":f.endsWith("css")?"text/css":f.endsWith("png")?"image/png":"application/json";
                    try{
                        Map<String,String> headers=new HashMap<>();
                        headers.put("Content-Security-Policy","default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; font-src data:; manifest-src 'self'; base-uri 'none'; form-action 'none'");
                        return new WebResourceResponse(mime,"UTF-8",200,"OK",headers,getAssets().open(f.substring(1)));
                    }catch(IOException ignored){}
                }
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(new JS(),"NativeCM");
        web.loadUrl("https://"+HOST+"/index.html");
    }
    @Override public void onBackPressed(){web.evaluateJavascript("document.querySelector('dialog[open]') ? ((()=>{let d=document.querySelector('dialog[open]');if(d.dispatchEvent(new Event('cancel',{cancelable:true})))d.close()})(),true) : (window.cmBack && window.cmBack())",s->{if(!"true".equals(s))moveTaskToBack(true);});}
    @Override protected void onDestroy(){io.shutdownNow();web.removeJavascriptInterface("NativeCM");web.destroy();super.onDestroy();}
    private void reply(String id,JSONObject o){
        runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript("window.cmReply("+JSONObject.quote(id)+","+o.toString().replace("\u2028","\\u2028").replace("\u2029","\\u2029")+")",null);});
    }
    private JSONObject kv(String k,Object v){try{return new JSONObject().put(k,v);}catch(Exception e){throw new RuntimeException(e);}}
    public class JS {
        @JavascriptInterface public boolean systemDark(){return darkSystem();}
        @JavascriptInterface public void appearance(String mode,boolean dark){
            if("system".equals(mode)||"light".equals(mode)||"dark".equals(mode))runOnUiThread(()->Main.this.appearance(mode,dark));
        }
        @JavascriptInterface public void post(String json){
            try{
                JSONObject m=new JSONObject(json);
                String id=m.getString("id"),action=m.getString("action");
                JSONObject b=m.getJSONObject("body");
                io.execute(()->{
                    try{handle(id,action,b);}
                    catch(SSLException e){reply(id,Transport.error("电脑证书校验失败，请在可信电脑上重新扫码。","tls"));}
                    catch(IllegalArgumentException e){reply(id,Transport.error("请使用电脑端新生成的配对码或链接。","invalid"));}
                    catch(Exception e){reply(id,Transport.error("暂时连不上电脑，请检查网络和电脑端转发状态。","network"));}
                });
            }catch(Exception ignored){}
        }
    }
    private void handle(String id,String action,JSONObject b)throws Exception {
        SharedPreferences prefs=Transport.prefs(this);
        JSONObject result;
        switch(action){
            case "bootstrap":
                result=kv("paired",prefs.contains("key")).put("name",prefs.getString("name","")).put("watch",Watch.running);break;
            case "scan":runOnUiThread(()->{
                scanId=id;
                if(checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED)
                    requestPermissions(new String[]{Manifest.permission.CAMERA},10);
                else startActivityForResult(new Intent(this,Scan.class),11);
            });return;
            case "connect":{
                String[] values=Transport.parse(b.getString("url"));
                String previous=values[1].equals(prefs.getString("pin",""))?prefs.getString("key",""):"";
                result=Transport.post(values[0],values[1],previous,"pair",kv("token",values[2]).put("label",Build.MODEL));
                if(!result.has("error"))pending=values;break;
            }
            case "check":{
                String[] values=pending;
                if(values==null)throw new IOException();
                result=Transport.post(values[0],values[1],"","check",b);
                if(result.has("key"))synchronized(Transport.class){
                    if(values!=pending)throw new IOException();
                    prefs.edit().putString("key",result.getString("key")).putString("publicPin",result.optString("publicPin")).putString("url",values[0]).putString("pin",values[1]).putString("name",result.optString("name")).commit();
                    pending=null;result.remove("key");
                }
                break;
            }
            case "watch":runOnUiThread(()->{
                notifyId=id;
                if(!b.optBoolean("on")){stopService(new Intent(this,Watch.class));reply(id,kv("watch",false));}
                else if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},12);
                else startWatch();
            });return;
            case "forget":stopService(new Intent(this,Watch.class));synchronized(Transport.class){pending=null;prefs.edit().clear().commit();}result=new JSONObject();break;
            case "copy":{
                String text=b.getString("text");
                runOnUiThread(()->{
                    try{getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Codex",text));reply(id,new JSONObject());}
                    catch(Exception e){reply(id,Transport.error("复制失败","copy"));}
                });return;
            }
            case "list":case "history":case "send":case "unlink":case "catalog":case "choose":case "usage":case "models":case "configure":case "new":result=Transport.api(this,action,b);break;
            default:throw new IllegalArgumentException();
        }
        reply(id,result);
    }
    private void startWatch(){
        try{startForegroundService(new Intent(this,Watch.class));reply(notifyId,kv("watch",true));}
        catch(Exception e){reply(notifyId,Transport.error("系统未允许后台提醒。","notify"));}
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] results){
        boolean ok=results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED;
        if(code==10){
            if(ok)startActivityForResult(new Intent(this,Scan.class),11);
            else reply(scanId,Transport.error("没有相机权限，可改用配对链接。","camera"));
        }else if(code==12){
            if(ok)startWatch();else reply(notifyId,Transport.error("需要通知权限才能开启后台提醒。","notify"));
        }
    }
    @Override protected void onActivityResult(int req,int code,Intent data){
        if(req==11)reply(scanId,kv("url",code==RESULT_OK&&data!=null?data.getStringExtra("url"):""));
    }
}
