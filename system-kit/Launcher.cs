using System;
using System.IO;
using System.Diagnostics;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Windows.Forms;
using System.Drawing;
using System.Threading.Tasks;

class SystemWindow : Form {
    readonly string folder = AppDomain.CurrentDomain.BaseDirectory;
    readonly string root = Environment.GetEnvironmentVariable("SM_SYSTEM_ROOT") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SintezMery","System-1");
    readonly Label state = new Label {AutoSize=true,MaximumSize=new Size(500,0),Text="Проверка служб…"};
    readonly FlowLayoutPanel panel = new FlowLayoutPanel {Dock=DockStyle.Fill,Padding=new Padding(14),AutoScroll=true};
    string url;
    [STAThread] static int Main(string[] args) {
        if(args.Length==1 && args[0]=="--private-dir")return ProtectDirectory();
        Application.EnableVisualStyles();
        using(var form=new SystemWindow()){
            if(args.Length==1 && args[0]=="--smoke"){ form.CreateControl(); return 0; }
            Application.Run(form);
        }
        return 0;
    }
    static int ProtectDirectory(){
        try{
            string dir=Environment.GetEnvironmentVariable("SM_PRIVATE_PATH");
            if(String.IsNullOrEmpty(dir) || !Path.IsPathRooted(dir))throw new IOException("Требуется полный путь каталога.");
            var user=WindowsIdentity.GetCurrent().User;
            var system=new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null);
            var admins=new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid,null);
            var inheritance=InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
            var info=new DirectoryInfo(dir);
            if(!info.Exists){
                var acl=new DirectorySecurity();
                acl.SetAccessRuleProtection(true,false);
                acl.SetOwner(user);
                foreach(var sid in new[]{user,system,admins})
                    acl.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.FullControl,inheritance,PropagationFlags.None,AccessControlType.Allow));
                info.Create(acl);
                info.Refresh();
            }
            if((info.Attributes & FileAttributes.ReparsePoint)!=0)throw new IOException("Путь содержит точку соединения.");
            // Check existing directories, including ones left by a failed installation.
            // Never replace an existing ACL or start services with a permissive fallback.
            var actual=info.GetAccessControl(AccessControlSections.Access | AccessControlSections.Owner);
            if(!actual.AreAccessRulesProtected || !user.Equals(actual.GetOwner(typeof(SecurityIdentifier))))
                throw new UnauthorizedAccessException("Ожидались текущий владелец и защищённые права NTFS без наследования.");
            bool hasUser=false,hasSystem=false,hasAdmins=false;
            foreach(FileSystemAccessRule rule in actual.GetAccessRules(true,true,typeof(SecurityIdentifier))){
                var sid=rule.IdentityReference;
                if(rule.IsInherited || rule.AccessControlType!=AccessControlType.Allow ||
                   rule.FileSystemRights!=FileSystemRights.FullControl || rule.InheritanceFlags!=inheritance ||
                   rule.PropagationFlags!=PropagationFlags.None || !(user.Equals(sid)||system.Equals(sid)||admins.Equals(sid)))
                    throw new UnauthorizedAccessException("В каталоге обнаружены несовместимые разрешения NTFS.");
                hasUser|=user.Equals(sid);hasSystem|=system.Equals(sid);hasAdmins|=admins.Equals(sid);
            }
            if(!(hasUser && hasSystem && hasAdmins))throw new UnauthorizedAccessException("Отсутствуют обязательные разрешения NTFS.");
            return 0;
        }catch(Exception e){
            using(var error=new StreamWriter(Console.OpenStandardError(),new UTF8Encoding(false))){
                error.WriteLine(e.Message+" (HRESULT 0x"+e.HResult.ToString("X8")+")");
            }
            return 1;
        }
    }
    SystemWindow(){
        Text="Диспетчер · СИНТЕЗ МЕРЫ"; ClientSize=new Size(540,230);
        Controls.Add(panel); panel.Controls.Add(state); panel.SetFlowBreak(state,true);
        ActionButton("Открыть Кухонное бюро",async()=>await Open());
        ActionButton("Код первого входа",async()=>{await Task.Yield(); OpenFile("Data","setup-code.txt");});
        ActionButton("Центр лицензирования",async()=>{await Task.Yield();OpenUrl(File.ReadAllText(Path.Combine(root,"Data","license-admin-url.txt")));});
        ActionButton("Доступ владельца центра",async()=>{await Task.Yield();OpenFile("Licensing","owner.txt");});
        ActionButton("Локальная сеть",async()=>await Network());
        ActionButton("Только этот компьютер",async()=>{
            if(MessageBox.Show("Отключить сетевые рабочие места и перезапустить локальное Бюро?",Text,MessageBoxButtons.YesNo)!=DialogResult.Yes)return;
            await Command("stop");await Command("lan-off");await Open();
        });
        ActionButton("Остановить службы",async()=>{
            if(MessageBox.Show("Завершить обслуживание всех рабочих мест?",Text,MessageBoxButtons.YesNo)!=DialogResult.Yes)return;
            state.Text=await Command("stop");
        });
        Shown+=async (sender,e)=>await Guard(Open);
    }
    void OpenFile(string sub,string name){
        var file=Path.Combine(root,sub,name);
        if(!File.Exists(file))throw new Exception("Файл отсутствует. Код первого входа доступен только до создания владельца.");
        Process.Start("notepad.exe",Quote(file));
    }
    void ActionButton(string caption,Func<Task> action){
        var b=new Button{Text=caption,AutoSize=true,MinimumSize=new Size(140,32)};
        panel.Controls.Add(b);b.Click+=async(s,e)=>await Guard(action);
    }
    async Task Guard(Func<Task> action){
        panel.Enabled=false;
        try{await action();}catch(Exception e){state.Text=e.Message;MessageBox.Show(e.Message,Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);}
        finally{panel.Enabled=true;}
    }
    static string Quote(string s){return "\""+s+"\"";}
    async Task<string> Command(string args){
        var psi=new ProcessStartInfo(Path.Combine(folder,"node.exe"),Quote(Path.Combine(folder,"system-kit","launch.mjs"))+" "+args){
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardError=true,RedirectStandardOutput=true,
            StandardErrorEncoding=Encoding.UTF8,StandardOutputEncoding=Encoding.UTF8,WorkingDirectory=folder
        };
        using(var child=Process.Start(psi)){
            var output=child.StandardOutput.ReadToEndAsync();var errors=child.StandardError.ReadToEndAsync();
            await Task.WhenAll(output,errors);await Task.Run(()=>child.WaitForExit());
            if(child.ExitCode!=0)throw new Exception(errors.Result.Trim());
            return output.Result.Trim();
        }
    }
    void OpenUrl(string address){
        var u=new Uri(address.Trim());
        if(!u.IsLoopback || u.Scheme!="http")throw new Exception("Неверный адрес локальной службы.");
        Process.Start(new ProcessStartInfo(u.AbsoluteUri){UseShellExecute=true});
    }
    async Task Open(){
        url=await Command("open");OpenUrl(url);state.Text="Службы работают. Закрытие этого окна оставляет их доступными.";
        var link=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"СИНТЕЗ МЕРЫ.lnk");
        if(!File.Exists(link)){
            dynamic sh=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic sc=sh.CreateShortcut(link);sc.TargetPath=Application.ExecutablePath;sc.WorkingDirectory=folder;sc.Save();
        }
    }
    async Task Network(){
        if(MessageBox.Show("Для включения сети нужен доверенный сертификат компьютера и его ключ в формате PEM. Завершите смену перед перезапуском служб. Продолжить?",Text,MessageBoxButtons.YesNo)!=DialogResult.Yes)return;
        using(var d=new OpenFileDialog()){
            d.Title="Сертификат HTTPS";if(d.ShowDialog()!=DialogResult.OK)return;string cert=d.FileName;
            d.Title="Закрытый ключ PEM";if(d.ShowDialog()!=DialogResult.OK)return;
            await Command("stop");
            string lan=null, error=null;
            try{lan=await Command("lan "+Quote(cert)+" "+Quote(d.FileName));}
            catch(Exception e){error=e.Message;}
            await Open();
            if(error!=null)throw new Exception(error);
            state.Text="Адрес для сотрудников: "+lan+"/business/";
        }
    }
}
