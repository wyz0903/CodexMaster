package local.codexmaster.mobile;
import android.app.*;
import android.content.*;
import android.os.*;
import org.json.*;
import java.util.*;
import java.util.concurrent.*;

public final class Watch extends Service {
    public static volatile boolean running;
    private final ScheduledExecutorService executor=Executors.newSingleThreadScheduledExecutor();
    private final Map<String,String> last=new HashMap<>();
    private NotificationManager manager;
    private PendingIntent open;
    private boolean online=true;
    private String revision="";
    public IBinder onBind(Intent i){return null;}
    private Notification.Builder note(String channel,String text){
        return new Notification.Builder(this,channel).setSmallIcon(R.drawable.notice)
            .setContentTitle("CodexMaster").setContentText(text).setContentIntent(open)
            .setVisibility(Notification.VISIBILITY_PRIVATE);
    }
    public void onCreate(){
        super.onCreate();
        manager=getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("connection","局域网连接",NotificationManager.IMPORTANCE_LOW));
        manager.createNotificationChannel(new NotificationChannel("message","新回复",NotificationManager.IMPORTANCE_DEFAULT));
        open=PendingIntent.getActivity(this,0,new Intent(this,Main.class),PendingIntent.FLAG_IMMUTABLE);
        startForeground(1,note("connection","正在监听电脑端回复").setOngoing(true).build());
        running=true;
        executor.scheduleWithFixedDelay(this::sync,0,9,TimeUnit.SECONDS);
    }
    private void status(boolean now){
        if(online==now||!running)return;
        online=now;manager.notify(1,note("connection",now?"正在监听电脑端回复":"电脑未连接，等待重新连接").setOngoing(true).build());
    }
    private void sync(){
        try{
            JSONObject r=Transport.api(this,"list",new JSONObject().put("revision",revision));
            if(!running)return;
            if("unauthorized".equals(r.optString("code"))){stopSelf();return;}
            if(r.optBoolean("unchanged")){status(true);return;}
            JSONArray chats=r.getJSONArray("threads");
            revision=r.optString("revision");
            Set<String> active=new HashSet<>();
            boolean fresh=false;
            for(int n=0;n<chats.length();n++){
                JSONObject chat=chats.getJSONObject(n);
                String id=chat.getString("id"),msg=chat.optString("lastId");
                active.add(id);
                if(msg.isEmpty())continue;
                String old=last.put(id,msg);
                if(old!=null&&!old.equals(msg)&&"agent".equals(chat.optString("role")))fresh=true;
            }
            last.keySet().retainAll(active);
            status(true);
            if(fresh&&running)manager.notify(2,note("message","Codex 有新回复，点按查看").setAutoCancel(true).build());
        }catch(Exception e){status(false);}
    }
    public int onStartCommand(Intent i,int flags,int n){return START_NOT_STICKY;}
    public void onDestroy(){running=false;executor.shutdownNow();manager.cancel(2);super.onDestroy();}
}
