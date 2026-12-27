using System;
using System.IO;
using System.Diagnostics;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Windows.Forms;
using System.Drawing;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Web.Script.Serialization;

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
    static Dictionary<string,object> Obj(object value){
        return value as Dictionary<string,object> ?? new Dictionary<string,object>();
    }
    static object Get(Dictionary<string,object> map,string name){object v;return map.TryGetValue(name,out v)?v:null;}
    static string Txt(Dictionary<string,object> map,string name){var v=Get(map,name);return v==null?"—":Convert.ToString(v);}
    static bool Yes(Dictionary<string,object> map,string name){return Object.Equals(Get(map,name),true);}
    static object[] Arr(Dictionary<string,object> map,string name){return Get(map,name) as object[] ?? new object[0];}
    class Adapter {
        public string Name,IP;
        public override string ToString(){return Name+" · "+IP;}
    }
    Dictionary<string,object> Parse(string raw){
        return Obj(new JavaScriptSerializer().DeserializeObject(raw));
    }
    Bitmap DrawQR(object[] rows){
        if(rows.Length!=29)return null;
        var bmp=new Bitmap(37*6,37*6);
        using(var g=Graphics.FromImage(bmp)){
            g.Clear(Color.White);
            for(int y=0;y<29;y++){
                var row=Convert.ToString(rows[y]);if(row.Length!=29){bmp.Dispose();return null;}
                for(int x=0;x<29;x++)if(row[x]=='1')g.FillRectangle(Brushes.Black,(x+4)*6,(y+4)*6,6,6);
            }
        }
        return bmp;
    }
    async Task Network(){
        var data=Parse(await Command("lan-status"));
        using(var dialog=new Form{Text="Локальная сеть · СМ — Диспетчер",StartPosition=FormStartPosition.CenterParent,
            ClientSize=new Size(650,690),MinimumSize=new Size(570,560)}){
            var layout=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,Padding=new Padding(12)};
            dialog.Controls.Add(layout);
            dialog.FormClosing+=(s,e)=>{if(!layout.Enabled)e.Cancel=true;};
            var heading=new Label{AutoSize=true,Font=new Font(Font,FontStyle.Bold),Text="Рабочие устройства РестоВектора"};
            var summary=new Label{AutoSize=true,MaximumSize=new Size(585,0)};
            var choice=new ComboBox{Width=575,DropDownStyle=ComboBoxStyle.DropDownList};
            var address=new TextBox{ReadOnly=true,Width=575};
            var qr=new PictureBox{Width=222,Height=222,SizeMode=PictureBoxSizeMode.CenterImage};
            var trust=new TextBox{ReadOnly=true,Width=575,Multiline=true,Height=48};
            var details=new Label{AutoSize=true,MaximumSize=new Size(585,0)};
            var clients=new TextBox{ReadOnly=true,Multiline=true,Width=575,Height=68,ScrollBars=ScrollBars.Vertical};
            var buttons=new FlowLayoutPanel{Width=575,AutoSize=true,WrapContents=true};
            var note=new Label{AutoSize=true,MaximumSize=new Size(585,0),Text="Экспортируйте только публичный CA. Перенесите его лично на телефон (USB), сверьте SHA-256 и подтвердите установку в настройках Android. Не обходите предупреждение HTTPS. QR содержит только адрес. Не включайте переадресацию портов."};
            layout.Controls.Add(heading);layout.Controls.Add(summary);
            layout.Controls.Add(new Label{AutoSize=true,Text="Выберите основной проводной или Wi-Fi адаптер"});layout.Controls.Add(choice);
            layout.Controls.Add(buttons);layout.Controls.Add(address);layout.Controls.Add(qr);layout.Controls.Add(trust);
            layout.Controls.Add(note);layout.Controls.Add(details);layout.Controls.Add(new Label{AutoSize=true,Text="Недавние авторизованные LAN-адреса (5 минут)"});layout.Controls.Add(clients);
            Button enable=null,disable=null,restore=null,export=null,copy=null,copyFingerprint=null;
            Action refresh=delegate{
                var old=choice.SelectedItem as Adapter;var selected=old==null?Txt(data,"ip"):old.IP;
                choice.Items.Clear();
                foreach(var val in Arr(data,"adapters")){
                    var a=Obj(val);if(Yes(a,"candidate"))choice.Items.Add(new Adapter{Name=Txt(a,"name"),IP=Txt(a,"ip")});
                }
                for(int i=0;i<choice.Items.Count;i++)if(((Adapter)choice.Items[i]).IP==selected)choice.SelectedIndex=i;
                if(choice.SelectedIndex<0 && choice.Items.Count==1)choice.SelectedIndex=0;
                summary.Text="Службы: "+(Yes(data,"running")?"работают":"остановлены")+
                    " | LAN: "+(Yes(data,"active")?"работает":Yes(data,"enabled")?"приостановлен":"выключен")+
                    "\r\nIP: "+Txt(data,"ip")+" | Порт: "+Txt(data,"port")+" · "+Txt(data,"portState")+
                    "\r\nОткрытых смен: "+Txt(data,"shifts")+", заказов: "+Txt(data,"orders");
                address.Text=Get(data,"url") as string ?? "";
                if(qr.Image!=null){qr.Image.Dispose();qr.Image=null;}qr.Image=DrawQR(Arr(data,"qr"));
                qr.Visible=qr.Image!=null;
                var ca=Obj(Get(data,"ca"));var cert=Obj(Get(data,"cert"));
                trust.Text=ca.Count>0?"Корневой CA SHA-256: "+Txt(ca,"fingerprint")+"\r\nСертификат сервера до "+Txt(cert,"expires"):"Локальный CA ещё не создан или используется внешний сертификат.";
                var diag=Obj(Get(data,"diagnostics"));
                var names=new List<string>();foreach(var val in Arr(diag,"vpnAdapters"))names.Add(Convert.ToString(val));
                var proxy=Yes(diag,"proxyEnvironment")?" · Прокси среды обнаружен":"";
                details.Text="Системный прокси: "+Txt(diag,"systemProxy")+proxy+"; VPN-подобные адаптеры: "+(names.Count==0?"не обнаружены":String.Join(", ",names.ToArray()))+
                    "\r\n"+Txt(data,"firewall")+"\r\n"+(Get(data,"httpsState")??"")+"\r\n"+(Get(data,"problem")??"")+(Yes(data,"legacy")?"\r\nРаботает прежний сервер. Завершите смены и остановите его в старом Диспетчере.":"");
                var list=new List<string>();foreach(var item in Arr(data,"clients")){var c=Obj(item);list.Add(Txt(c,"ip")+" · "+Txt(c,"lastSeen"));}
                clients.Text=list.Count==0?"Нет подтверждённых недавних LAN-запросов.":String.Join("\r\n",list.ToArray());
                if(enable!=null)enable.Enabled=choice.SelectedItem!=null&&!Yes(data,"legacy");
                if(restore!=null)restore.Enabled=choice.SelectedItem!=null&&!Yes(data,"legacy")&&Yes(data,"enabled");
                if(disable!=null)disable.Enabled=Yes(data,"enabled")&&!Yes(data,"legacy");
                if(export!=null)export.Enabled=Get(ca,"der")!=null;
                if(copy!=null)copy.Enabled=address.Text.Length>0;
                if(copyFingerprint!=null)copyFingerprint.Enabled=Get(ca,"fingerprint")!=null;
            };
            Func<string,bool,Task> run=async (verb,confirm)=>{
                if(confirm && MessageBox.Show(dialog,"Изменить подключение? Рабочие места кратковременно отключатся. При открытой смене или заказе операция будет отклонена.",dialog.Text,MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return;
                var a=choice.SelectedItem as Adapter;
                var arg=(verb=="lan-auto"||verb=="lan-restore")&&a!=null?" "+Quote(a.IP):"";
                layout.Enabled=false;
                try{
                    string failure=null;
                    try{data=Parse(await Command(verb+arg));}
                    catch(Exception e){failure=e.Message;}
                    if(failure!=null){
                        MessageBox.Show(dialog,failure,dialog.Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);
                        try{data=Parse(await Command("lan-status"));}catch{}
                    }
                }finally{layout.Enabled=true;refresh();}
            };
            Func<string,Func<Task>,Button> button=(caption,action)=>{
                var b=new Button{Text=caption,AutoSize=true,MinimumSize=new Size(140,32)};
                b.Click+=async(s,e)=>{try{await action();}catch(Exception ex){MessageBox.Show(dialog,ex.Message,dialog.Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);}};
                buttons.Controls.Add(b);return b;
            };
            enable=button("Включить LAN",async()=>await run("lan-auto",true));
            disable=button("Выключить LAN",async()=>await run("lan-off",true));
            restore=button("Восстановить",async()=>await run("lan-restore",true));
            button("Диагностика",async()=>await run("lan-diagnose",false));
            button("Обновить",async()=>await run("lan-status",false));
            copy=button("Копировать адрес",async()=>{await Task.Yield();if(address.Text.Length>0)Clipboard.SetText(address.Text);});
            export=button("Сохранить CA (.cer)",async()=>{
                await Task.Yield();var der=Get(Obj(Get(data,"ca")),"der") as string;
                if(der==null)return;
                using(var save=new SaveFileDialog{Filter="Публичный сертификат CA (*.cer)|*.cer",FileName="SM-LAN-CA.cer",AddExtension=true,OverwritePrompt=true}){
                    if(save.ShowDialog(dialog)==DialogResult.OK)File.WriteAllBytes(save.FileName,Convert.FromBase64String(der));
                }
            });
            copyFingerprint=button("Копировать SHA-256",async()=>{await Task.Yield();var fp=Get(Obj(Get(data,"ca")),"fingerprint") as string;if(fp!=null)Clipboard.SetText(fp);});
            button("Журнал LAN",async()=>{await Task.Yield();OpenFile("Config\\SM-Dispatcher","lan.log");});
            choice.SelectedIndexChanged+=(s,e)=>{if(enable!=null)enable.Enabled=choice.SelectedItem!=null&&!Yes(data,"legacy");if(restore!=null)restore.Enabled=choice.SelectedItem!=null&&!Yes(data,"legacy")&&Yes(data,"enabled");};
            refresh();
            dialog.ShowDialog(this);
            if(qr.Image!=null){qr.Image.Dispose();qr.Image=null;}
        }
    }
}
