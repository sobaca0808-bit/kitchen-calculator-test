using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Dict = System.Collections.Generic.Dictionary<string,object>;

[assembly: AssemblyTitle("СМ — Диспетчер")]
[assembly: AssemblyCompany("Синтез Меры")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

internal static class Runtime {
    internal static readonly string Home = AppDomain.CurrentDomain.BaseDirectory;
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static readonly string SettingsFile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SintezMery","Dispatcher","desktop.json");
    internal static string Root="", Node=""; internal static bool Boot;
    internal static string Text(Dict d,string k) { object v; return d!=null && d.TryGetValue(k,out v) && v!=null ? Convert.ToString(v) : ""; }
    internal static Dict Map(Dict d,string k) { object v; return d!=null && d.TryGetValue(k,out v) ? v as Dict : null; }
    internal static void Load() {
        if(File.Exists(SettingsFile)){
            var s=Json.Deserialize<Dict>(File.ReadAllText(SettingsFile));
            if(Text(s,"format")!="1") throw new Exception("Неизвестная версия настроек Диспетчера.");
            Root=Text(s,"root"); Node=Text(s,"node"); Boot=Text(s,"boot")=="True";
        }
        if(Node==""){
            var candidates=new List<string>{Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs")};
            candidates.AddRange((Environment.GetEnvironmentVariable("PATH")??"").Split(';'));
            foreach(var dir in candidates) if(Path.IsPathRooted(dir.Trim('"'))){
                var exe=Path.Combine(dir.Trim('"'),"node.exe"); if(File.Exists(exe)){ Node=exe;break; }
            }
        }
    }
    internal static void Save() {
        Directory.CreateDirectory(Path.GetDirectoryName(SettingsFile));
        string t=SettingsFile+"."+Guid.NewGuid()+".tmp";
        File.WriteAllText(t,Json.Serialize(new {format=1,root=Root,node=Node,boot=Boot}),new UTF8Encoding(false));
        if(File.Exists(SettingsFile))File.Replace(t,SettingsFile,null);else File.Move(t,SettingsFile);
    }
    static async Task<string> Invoke(ProcessStartInfo s,string input){
        s.UseShellExecute=false;s.CreateNoWindow=true;s.RedirectStandardOutput=true;s.RedirectStandardError=true;s.RedirectStandardInput=true;
        s.StandardOutputEncoding=Encoding.UTF8;s.StandardErrorEncoding=Encoding.UTF8;
        using(var p=new Process{StartInfo=s}){
            p.Start();var stdout=p.StandardOutput.ReadToEndAsync();var stderr=p.StandardError.ReadToEndAsync();
            byte[] bytes=Encoding.UTF8.GetBytes(input);await p.StandardInput.BaseStream.WriteAsync(bytes,0,bytes.Length);p.StandardInput.Close();
            await Task.WhenAll(stdout,stderr);await Task.Run((Action)p.WaitForExit);
            if(p.ExitCode!=0 && String.IsNullOrWhiteSpace(stdout.Result))throw new Exception("Windows не выполнила операцию. Проверьте права, версию Node.js и доступ к папке.");
            return stdout.Result.Trim();
        }
    }
    internal static async Task<Dict> Call(string op,object args=null){
        if(!File.Exists(Node))throw new Exception("Укажите node.exe версии 24 в настройках. Можно использовать локальный установщик.");
        if(String.IsNullOrEmpty(Root))throw new Exception("Сначала выберите рабочую папку.");
        var s=new ProcessStartInfo(Node,"--use-system-ca \""+Path.Combine(Home,"engine","cli.mjs")+"\"");
        foreach(string k in new[]{"NODE_OPTIONS","NODE_PATH","NODE_EXTRA_CA_CERTS","NODE_TLS_REJECT_UNAUTHORIZED"})s.EnvironmentVariables.Remove(k);
        var result=Json.Deserialize<Dict>(await Invoke(s,Json.Serialize(new {root=Root,op=op,args=args??new Dict()})));
        if(result.ContainsKey("error"))throw new Exception(Text(result,"error"));if(result.ContainsKey("pending"))throw new Exception(Text(result,"message"));
        return result;
    }
    internal static async Task InstallNode(string path){
        var ps=Path.Combine(Environment.SystemDirectory,"WindowsPowerShell","v1.0","powershell.exe");
        var s=new ProcessStartInfo(ps,"-NoProfile -NonInteractive -File \""+Path.Combine(Home,"win","node-installer.ps1")+"\"");
        s.EnvironmentVariables["SM_NODE_INSTALLER"]=path;
        if(await Invoke(s,"")!="OK")throw new Exception("Подпись или установка Node.js не подтверждена.");
    }
    internal static async Task AutoStart(bool enable){
        var script=Path.Combine(Home,"win","startup.ps1");
        var ps=Path.Combine(Environment.SystemDirectory,"WindowsPowerShell","v1.0","powershell.exe");
        var s=new ProcessStartInfo(ps,"-NoProfile -NonInteractive -File \""+script+"\" "+(enable?"Enable":"Disable"));
        if(await Invoke(s,"")!="OK")throw new Exception("Планировщик не подтвердил изменение задания.");
        Boot=enable;Save();
    }
    internal static void Open(string target){Process.Start(new ProcessStartInfo(target){UseShellExecute=true});}
    [STAThread] static int Main(string[] args){
        Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        try {
            Load();
            if(Array.IndexOf(args,"--boot")>=0){Call("recover").GetAwaiter().GetResult();Call("start").GetAwaiter().GetResult();return 0;}
            using(var form=new Dashboard()){
                if(Array.IndexOf(args,"--gui-smoke")>=0){form.CreateControl();return form.Controls.Count>0?0:1;}
                Application.Run(form);
            }
            return 0;
        }catch(Exception e){if(Array.IndexOf(args,"--boot")<0)MessageBox.Show(e.Message,"СМ — Диспетчер");return 1;}
    }
}
internal class Options {
    [DisplayName("Папка программы")] public string Program {get;set;}
    [DisplayName("Рабочая база (папка)")] public string Data {get;set;}
    [DisplayName("Резервные копии (папка)")] public string Backups {get;set;}
    [DisplayName("Адрес с протоколом и портом")] public string Origin {get;set;}
    [DisplayName("IP привязки сервера")] public string Bind {get;set;}
    [DisplayName("Сертификат PEM")] public string Cert {get;set;}
    [DisplayName("Закрытый ключ (путь)")] public string Key {get;set;}
    [DisplayName("Интервал копирования, ч")] public int Hours {get;set;}
    [DisplayName("Количество обычных копий")] public int Keep {get;set;}
    [DisplayName("Размер одного журнала, КиБ")] public int LogKiB {get;set;}
    internal Options(Dict c){Program=Runtime.Text(c,"program");Data=Runtime.Text(c,"data");Backups=Runtime.Text(c,"backups");Origin=Runtime.Text(c,"origin");Bind=Runtime.Text(c,"bind");Cert=Runtime.Text(c,"cert");Key=Runtime.Text(c,"key");Hours=Convert.ToInt32(c["hours"]);Keep=Convert.ToInt32(c["keep"]);LogKiB=Convert.ToInt32(c["logKiB"]);}
    internal object Args(){return new {program=Program,data=Data,backups=Backups,origin=Origin,bind=Bind,cert=Cert,key=Key,hours=Hours,keep=Keep,logKiB=LogKiB};}
}
