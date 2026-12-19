using System;
using System.Net;
using System.IO;
using System.Diagnostics;
using System.Windows.Forms;
using System.Drawing;
using System.Threading;
using System.Text;

class CodexMaster {
    static Process service;
    static volatile bool quitting;
    static string url;
    static string dir=AppDomain.CurrentDomain.BaseDirectory;
    static void Browse(bool preview=false){
        Process.Start(new ProcessStartInfo(preview ? url+"?preview" : url){UseShellExecute=true});
    }
    static void End(){
        quitting=true;
        if(service!=null && !service.HasExited){
            try{
                service.StandardInput.Close();
                if(!service.WaitForExit(2300)) service.Kill();
            }catch(IOException){}catch(InvalidOperationException){}
        }
    }
    [STAThread]
    public static int Main(string[] args){
        bool smoke=args.Length==1 && args[0]=="--smoke-test";
        int port;
        if(!int.TryParse(Environment.GetEnvironmentVariable("CM_PORT"),out port)||port<1||port>65535)port=37421;
        url="http://127.0.0.1:"+port+"/";
        bool owns;
        using(var mutex=new Mutex(true,"Local\\CodexMaster_Tray_"+port,out owns)){
            if(!owns){if(!smoke)Browse();return 0;}
            try {
                var psi=new ProcessStartInfo(Path.Combine(dir,"node.exe"),"relay.cjs --tray"){
                    UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=dir,
                    RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
                    StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8
                };
                psi.EnvironmentVariables["CM_PORT"]=port.ToString();
                psi.EnvironmentVariables.Remove("NODE_OPTIONS");
                service=Process.Start(psi);
                string line;
                do {line=service.StandardOutput.ReadLine();}while(line!=null&&!line.Contains(url.TrimEnd('/')));
                if(line==null){
                    string error=service.StandardError.ReadToEnd();
                    throw new Exception(error.Contains("EADDRINUSE")
                        ?"本机端口 "+port+" 正在使用，请检查转发程序是否已启动。"
                        :"启动失败，请检查安装包是否解压完整、数据目录是否可用。");
                }
                service.BeginErrorReadLine();
                if(smoke){
                    using(WebClient web=new WebClient()){
                        web.Proxy=null;web.Headers.Add("X-CM","1");web.Headers.Add("Content-Type","application/json");
                        string data=web.UploadString(url+"manage/catalog","POST","{}");
                        if(!data.Contains("\"threads\""))return 2;
                    }
                    return 0;
                }
                Application.EnableVisualStyles();
                using(var tray=new NotifyIcon()){
                    tray.Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                    tray.Text="CodexMaster "+Application.ProductVersion+" · 双击打开控制台";
                    tray.Visible=true;
                    var menu=new ContextMenuStrip();
                    menu.Items.Add("打开控制台",null,delegate{Browse();});
                    menu.Items.Add("手机预览（只读）",null,delegate{Browse(true);});
                    menu.Items.Add("打开安装包目录",null,delegate{Process.Start("explorer.exe","\""+dir.TrimEnd('\\')+"\"");});
                    menu.Items.Add(new ToolStripSeparator());
                    menu.Items.Add("退出转发程序",null,delegate{quitting=true;Application.Exit();});
                    tray.ContextMenuStrip=menu;
                    tray.DoubleClick+=delegate{Browse();};
                    var timer=new System.Windows.Forms.Timer(){Interval=2000};
                    timer.Tick+=delegate{if(!quitting&&service.HasExited){timer.Stop();MessageBox.Show("本地转发程序已停止，请重新启动。","CodexMaster");Application.Exit();}};
                    timer.Start();
                    if(!Array.Exists(args,a=>a=="--quiet"))Browse();
                    Application.Run();
                    timer.Dispose();
                    tray.Visible=false;
                }
                return 0;
            }catch(Exception e){
                if(!smoke)MessageBox.Show(e.Message,"CodexMaster",MessageBoxButtons.OK,MessageBoxIcon.Warning);
                else Console.Error.WriteLine(e.Message);
                return 1;
            }finally{if(service!=null){End();service.Dispose();}}
        }
    }
}
