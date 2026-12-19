package local.codexmaster.mobile;
import android.content.SharedPreferences;
import java.lang.reflect.Proxy;
import java.util.*;
import org.json.JSONObject;
public class RelocationCheck {
 public static void main(String[] args)throws Exception{
  var line=new java.io.BufferedReader(new java.io.InputStreamReader(System.in)).readLine();
  var test=new JSONObject(line);
  Map<String,String> values=new HashMap<>();
  for(String k:new String[]{"url","publicPin","key"})values.put(k,test.getString(k));
  var editor=Proxy.newProxyInstance(RelocationCheck.class.getClassLoader(),new Class[]{SharedPreferences.Editor.class},(p,m,a)->{
    if(m.getName().equals("putString")){values.put((String)a[0],(String)a[1]);return p;}
    if(m.getName().equals("commit"))return true;
    throw new AssertionError(m.getName());
  });
  var prefs=Proxy.newProxyInstance(RelocationCheck.class.getClassLoader(),new Class[]{SharedPreferences.class},(p,m,a)->{
    if(m.getName().equals("getString"))return values.getOrDefault(a[0],(String)a[1]);
    if(m.getName().equals("edit"))return editor;
    throw new AssertionError(m.getName());
  });
  var method=Transport.class.getDeclaredMethod("discover",SharedPreferences.class,String.class,String.class);
  method.setAccessible(true);
  if(!((Boolean)method.invoke(null,prefs,values.get("url"),values.get("key"))))throw new AssertionError("address not discovered");
  if(!test.getString("newUrl").equals(values.get("url")))throw new AssertionError("wrong IP");
  var list=Transport.post(values.get("url"),values.get("pin"),values.get("key"),"list",new JSONObject());
  if(list.getJSONArray("threads").length()!=1)throw new AssertionError("not authenticated");
  System.out.println("UDP discovery, TLS migration and old paired access passed.");
 }
}
