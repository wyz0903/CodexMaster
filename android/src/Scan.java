package local.codexmaster.mobile;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.drawable.GradientDrawable;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.util.List;
import java.util.concurrent.*;

@SuppressWarnings("deprecation")
public final class Scan extends Activity implements SurfaceHolder.Callback,Camera.PreviewCallback {
    private Camera camera;
    private SurfaceHolder holder;
    private final ExecutorService executor=Executors.newSingleThreadExecutor();
    private int width,height;
    private final QRCodeReader reader=new QRCodeReader();
    private int dp(float n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private final class Finder extends View {
        private final Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);
        Finder(){super(Scan.this);}
        @Override protected void onDraw(Canvas c){
            float x=getWidth()/2f,y=getHeight()/2f;
            float r=Math.min(dp(160),Math.min(x*.74f,y*.55f));
            pen.setColor(0x800b0f17);
            c.drawRect(0,0,getWidth(),y-r,pen);
            c.drawRect(0,y+r,getWidth(),getHeight(),pen);
            c.drawRect(0,y-r,x-r,y+r,pen);
            c.drawRect(x+r,y-r,getWidth(),y+r,pen);
            pen.setColor(0xffb099ff);pen.setStrokeWidth(dp(3));
            for(int i=0;i<4;i++){
                c.drawLine(x-r,y-r,x-r+dp(26),y-r,pen);
                c.drawLine(x-r,y-r,x-r,y-r+dp(26),pen);
                c.rotate(90,x,y);
            }
        }
    }
    @Override public void onCreate(Bundle b){
        super.onCreate(b);
        FrameLayout frame=new FrameLayout(this);
        frame.setBackgroundColor(Color.BLACK);
        SurfaceView preview=new SurfaceView(this);
        holder=preview.getHolder();holder.addCallback(this);
        frame.addView(preview);
        frame.addView(new Finder());
        TextView hint=new TextView(this);
        hint.setText("将电脑上的配对二维码放在画面中央");
        hint.setTextSize(15);hint.setTextColor(0xffe8eef7);
        hint.setBackgroundColor(0xe60f141d);hint.setGravity(Gravity.CENTER);
        hint.setPadding(dp(16),dp(57),dp(16),dp(18));
        frame.addView(hint,new FrameLayout.LayoutParams(-1,-2,Gravity.TOP));
        Button cancel=new Button(this);cancel.setText("取消扫码");cancel.setOnClickListener(v->finish());
        cancel.setTextSize(14);cancel.setTextColor(Color.WHITE);
        GradientDrawable shape=new GradientDrawable();shape.setCornerRadius(dp(6));shape.setColor(0xff6853c3);
        cancel.setBackground(shape);
        FrameLayout.LayoutParams bottom=new FrameLayout.LayoutParams(dp(152),dp(44),Gravity.BOTTOM|Gravity.CENTER_HORIZONTAL);
        bottom.bottomMargin=dp(60);frame.addView(cancel,bottom);setContentView(frame);
    }
    public void surfaceCreated(SurfaceHolder h){open();}
    public void surfaceChanged(SurfaceHolder h,int format,int w,int height){}
    public void surfaceDestroyed(SurfaceHolder h){release();}
    @Override protected void onPause(){release();super.onPause();}
    @Override protected void onResume(){super.onResume();if(holder.getSurface().isValid())open();}
    @Override protected void onDestroy(){executor.shutdownNow();super.onDestroy();}
    private void release(){
        Camera old=camera;camera=null;
        if(old==null)return;
        try{old.setPreviewCallbackWithBuffer(null);old.stopPreview();}
        catch(RuntimeException ignored){}
        finally{old.release();}
    }
    private void open(){
        if(camera!=null||isFinishing())return;
        try{
            camera=Camera.open();camera.setDisplayOrientation(90);
            Camera.Parameters params=camera.getParameters();
            List<String> modes=params.getSupportedFocusModes();
            if(modes!=null&&modes.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE))
                params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            Camera.Size best=null;
            for(Camera.Size sz:params.getSupportedPreviewSizes())
                if(sz.width<=1440&&(best==null||sz.width>best.width))best=sz;
            if(best!=null)params.setPreviewSize(best.width,best.height);
            params.setPreviewFormat(android.graphics.ImageFormat.NV21);
            camera.setParameters(params);
            Camera.Size size=camera.getParameters().getPreviewSize();
            width=size.width;height=size.height;
            camera.setPreviewDisplay(holder);
            camera.addCallbackBuffer(new byte[width*height*3/2]);
            camera.setPreviewCallbackWithBuffer(this);
            camera.startPreview();
        }catch(Exception e){
            release();
            Toast.makeText(this,"相机不可用，请改用配对链接",Toast.LENGTH_LONG).show();finish();
        }
    }
    // A single reusable NV21 buffer applies back-pressure until decoding finishes.
    public void onPreviewFrame(byte[] data,Camera c){
        if(c!=camera||isFinishing()||executor.isShutdown())return;
        int w=width,h=height;
        if(data==null||data.length<w*h){
            Toast.makeText(this,"无法读取相机画面，请改用配对链接",Toast.LENGTH_LONG).show();finish();return;
        }
        executor.execute(()->{
            String code=null;
            try{
                PlanarYUVLuminanceSource source=new PlanarYUVLuminanceSource(data,w,h,0,0,w,h,false);
                String url=reader.decode(new BinaryBitmap(new HybridBinarizer(source))).getText();
                if(Transport.JOIN.matcher(url).matches())code=url;
            }catch(Exception ignored){}
            final String result=code;
            runOnUiThread(()->{
                if(c!=camera||isFinishing()||isDestroyed())return;
                if(result!=null){
                    setResult(RESULT_OK,new Intent().putExtra("url",result));finish();
                }else getWindow().getDecorView().postDelayed(()->{
                    if(c!=camera||isFinishing())return;
                    try{c.addCallbackBuffer(data);}
                    catch(RuntimeException e){release();finish();}
                },65);
            });
        });
    }
}
