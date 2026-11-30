using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Dict = System.Collections.Generic.Dictionary<string,object>;

internal sealed class Dashboard : Form {
    static readonly Color Graphite=Color.FromArgb(28,35,39), PanelColor=Color.FromArgb(40,50,54), Accent=Color.FromArgb(92,218,185);
    readonly TabControl tabs=new TabControl{Dock=DockStyle.Fill};
    readonly Label message=new Label{Dock=DockStyle.Bottom,Height=53,Padding=new Padding(16,8,8,2),ForeColor=Accent,AutoEllipsis=true};
    readonly Label summary=new Label{AutoSize=true,Margin=new Padding(8,12,8,12)};
    readonly PropertyGrid props=new PropertyGrid{Dock=DockStyle.Fill,ToolbarVisible=false,HelpVisible=false,PropertySort=PropertySort.Alphabetical};
    readonly ListBox copies=new ListBox{Dock=DockStyle.Fill,HorizontalScrollbar=true};
    readonly ComboBox programs=Combo(),databases=Combo();
    readonly Label found=new Label{AutoSize=true,MaximumSize=new Size(720,0)};
    readonly FlowLayoutPanel home=Body(),settingsActions=Buttons(),backupActions=Buttons(),adoption=Body();
    Dict config,lastCheck;string archive="",expanded="",candidate="";bool busy;
    class Item {
        internal Dict Values;readonly string label;
        internal Item(Dict d,string text){Values=d;label=text;}
        public override string ToString(){return label;}
    }
    static ComboBox Combo(){return new ComboBox{DropDownStyle=ComboBoxStyle.DropDownList,Width=660,DropDownWidth=840,Margin=new Padding(6)};}
    static FlowLayoutPanel Body(){return new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(12),FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,BackColor=Graphite,ForeColor=Color.WhiteSmoke};}
    static FlowLayoutPanel Buttons(){return new FlowLayoutPanel{AutoSize=true,WrapContents=true,BackColor=PanelColor,Padding=new Padding(5),Margin=new Padding(4)};}
    static string T(Dict d,string k){return Runtime.Text(d,k);}
    static string Display(string s){return String.IsNullOrEmpty(s)?"—":s;}
    static string Date(string s){DateTimeOffset d;return DateTimeOffset.TryParse(s,out d)?d.ToLocalTime().ToString("dd.MM.yyyy HH:mm"):Display(s);}
    static bool Confirm(string s){return MessageBox.Show(s,"СМ — Диспетчер",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes;}
    static string Folder(string title){using(var d=new FolderBrowserDialog{Description=title,ShowNewFolderButton=true})return d.ShowDialog()==DialogResult.OK?d.SelectedPath:"";}
    static string FileName(string title,string filter){using(var d=new OpenFileDialog{Title=title,Filter=filter,CheckFileExists=true})return d.ShowDialog()==DialogResult.OK?d.FileName:"";}
    static Task Done(){return Task.FromResult(0);}
    static object[] Rows(Dict d,string key){var values=d[key] as System.Collections.IEnumerable;var list=new List<object>();if(values!=null)foreach(var v in values)list.Add(v);return list.ToArray();}
    TabPage Page(string title,Control body){var p=new TabPage(title){BackColor=Graphite,ForeColor=Color.WhiteSmoke};p.Controls.Add(body);tabs.TabPages.Add(p);return p;}
    Button Action(FlowLayoutPanel panel,string title,Func<Task> action){
        var b=new Button{Text=title,AutoSize=true,MinimumSize=new Size(110,40),Padding=new Padding(8,3,8,3),BackColor=PanelColor,ForeColor=Color.WhiteSmoke,FlatStyle=FlatStyle.Flat,Margin=new Padding(4)};
        b.FlatAppearance.BorderColor=Color.FromArgb(83,114,110);b.Click+=async delegate{await Guard(action);};panel.Controls.Add(b);return b;
    }
    async Task Guard(Func<Task> action){
        if(busy)return;busy=true;tabs.Enabled=false;UseWaitCursor=true;
        try{await action();}catch(Exception e){message.Text=e.Message;MessageBox.Show(this,e.Message,"СМ — Диспетчер",MessageBoxButtons.OK,MessageBoxIcon.Warning);}
        finally{UseWaitCursor=false;tabs.Enabled=true;busy=false;}
    }
    public Dashboard(bool smoke){
        Text="СМ — Диспетчер 1.0";Font=new Font("Segoe UI",10);BackColor=Graphite;ForeColor=Color.WhiteSmoke;Size=new Size(900,700);MinimumSize=new Size(690,575);
        AutoScaleMode=AutoScaleMode.Dpi;StartPosition=FormStartPosition.CenterScreen;AllowDrop=true;
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        var heading=new Label{Text="СИНТЕЗ МЕРЫ   /   Диспетчер",Font=new Font("Segoe UI",17,FontStyle.Bold),Height=58,Dock=DockStyle.Top,Padding=new Padding(16,10,0,0),ForeColor=Accent};
        Controls.Add(tabs);Controls.Add(message);Controls.Add(heading);
        Page("РестоВектор",home);home.Controls.Add(summary);summary.Text="Выберите рабочую папку для подключения РестоВектора.";
        var source=Buttons();home.Controls.Add(source);
        Action(source,"Рабочая папка…",SelectRoot);Action(source,"Выбрать ZIP…",async delegate{await SelectPackage(false);});Action(source,"Готовая папка…",async delegate{await SelectPackage(true);});
        var install=Buttons();home.Controls.Add(install);Action(install,"Установить",async delegate{await Install("install");});Action(install,"Обновить",async delegate{await Install("update");});
        Action(install,"Подключить существующую…",Discover);
        var server=Buttons();home.Controls.Add(server);Action(server,"Запустить",()=>Operate("start"));Action(server,"Остановить",async delegate{if(Confirm("Остановить РестоВектор и прервать доступ клиентов?"))await Operate("stop");});Action(server,"Перезапустить",async delegate{if(Confirm("Перезапустить РестоВектор?"))await Operate("restart");});
        Action(server,"Открыть приложение",async delegate{var r=await Runtime.Call("inspect");if(T(r,"health")!=T(config,"version")||T(r,"health")=="")throw new Exception("Работа выбранного сервера не подтверждена.");Runtime.Open(T(config,"origin"));});
        var service=Buttons();home.Controls.Add(service);Action(service,"Создать резервную копию",()=>Operate("backup"));Action(service,"Восстановить…",async delegate{tabs.SelectedIndex=1;await RefreshCopies();});Action(service,"Диагностика",Diagnose);Action(service,"Настройки",delegate{tabs.SelectedIndex=2;return Done();});
        var copyArea=new Panel{Dock=DockStyle.Fill};copyArea.Controls.Add(copies);backupActions.Dock=DockStyle.Bottom;copyArea.Controls.Add(backupActions);Page("Резервные копии",copyArea);
        Action(backupActions,"Проверить копии",RefreshCopies);Action(backupActions,"Создать",async delegate{await Operate("backup");await RefreshCopies();});
        Action(backupActions,"Восстановить выбранную",async delegate{var d=Choice(copies.SelectedItem);if(Confirm("Вернуть программу и данные к "+Date(T(d,"date"))+"? Изменения после этой даты будут заменены. Текущее состояние будет сохранено отдельной копией.")){await Operate("restore",new {from=T(d,"dir")});await RefreshCopies();}});
        Action(backupActions,"Экспорт…",async delegate{var d=Choice(copies.SelectedItem);var to=Folder("Выберите защищённую папку для копии с данными и учётными записями");if(to!="")await Operate("export",new {from=T(d,"dir"),to=to});});
        Action(backupActions,"Импорт…",async delegate{var f=Folder("Выберите папку точки с point.json");if(f!=""){await Operate("import",new {from=f});await RefreshCopies();}});
        var settings=new Panel{Dock=DockStyle.Fill};settings.Controls.Add(props);settingsActions.Dock=DockStyle.Bottom;settings.Controls.Add(settingsActions);Page("Настройки",settings);
        Action(settingsActions,"Применить",async delegate{if(props.SelectedObject==null)return;var o=(Options)props.SelectedObject;if(Confirm("Применить параметры и перезапустить работающий сервер? При смене папки будет создана отдельная копия.\n\nПрограмма: "+o.Program+"\nБаза: "+o.Data+"\nКопии: "+o.Backups+"\nАдрес: "+o.Origin))await Operate("settings",((Options)props.SelectedObject).Args());});
        Action(settingsActions,"Выбрать Node.js…",SelectNode);Action(settingsActions,"Установщик Node.js…",NodeInstaller);
        Action(settingsActions,"Автозапуск…",async delegate{if(config==null||T(config,"version")=="")throw new Exception("Сначала подключите продукт.");if(Confirm((Runtime.Boot?"Выключить":"Включить")+" запуск сервера при включении компьютера?")){await Runtime.AutoStart(!Runtime.Boot);await RefreshState();}});
        Action(settingsActions,"Исправить",async delegate{if(Confirm("Проверить служебные папки и восстановить прерванную операцию?"))await Operate("repair");});
        Action(settingsActions,"Сохранить диагностику…",Export);
        Page("Подключение установки",adoption);adoption.Controls.Add(found);found.Text="Найдите прежнюю программу и выберите базу своего заведения.";
        Action(adoption,"Найти установку",Discover);adoption.Controls.Add(new Label{Text="Программа",AutoSize=true});adoption.Controls.Add(programs);
        adoption.Controls.Add(new Label{Text="База и заведение",AutoSize=true});adoption.Controls.Add(databases);
        Action(adoption,"Другая папка программы…",delegate{return AddFolder(true);});Action(adoption,"Другая папка базы…",delegate{return AddFolder(false);});
        Action(adoption,"Подключить выбранные",Adopt);
        if(!smoke)Shown+=async delegate{await Guard(async delegate{if(Runtime.Root!=""){await Runtime.Call("recover");await RefreshState();}else message.Text=Runtime.Node==""?"Нужен Node.js 24 LTS. Откройте настройки и выберите установленный Node.js или установщик.":"Выберите рабочую папку. Для существующей установки укажите её корень.";});};
        FormClosing+=delegate(object sender,FormClosingEventArgs e){if(busy){e.Cancel=true;message.Text="Дождитесь завершения текущей операции."; }};
        DragEnter+=delegate(object sender,DragEventArgs e){if(!busy && e.Data.GetDataPresent(DataFormats.FileDrop))e.Effect=DragDropEffects.Copy;};
        DragDrop+=async delegate(object sender,DragEventArgs e){var files=(string[])e.Data.GetData(DataFormats.FileDrop);if(files!=null&&files.Length==1)await Guard(()=>Package(files[0],false));};
    }
    internal async Task Smoke(){
        await RefreshState();
        await Package(Path.Combine(Runtime.Home,"packages","restovector-stock-0.2.0.zip"),false);
        if(candidate!="0.2.0"||!summary.Text.Contains(candidate)||tabs.TabCount!=4)throw new Exception("Проверка окна не прошла.");
        await RefreshCopies();await Discover();if(tabs.SelectedIndex!=3)throw new Exception("Окно подключения недоступно.");
    }
    async Task SelectRoot(){
        var p=Folder("Рабочий корень РестоВектора. Для существующего сервера выберите его прежнюю папку.");if(p=="")return;
        if(Runtime.Boot && Runtime.Root!=p)throw new Exception("Перед сменой продукта выключите его автозапуск.");
        if(Runtime.Root!="" && Runtime.Root!=p && T(await Runtime.Call("inspect"),"state")=="Под управлением")throw new Exception("Перед сменой рабочей папки остановите текущий сервер.");var previous=Runtime.Root;Runtime.Root=p;
        try{await Runtime.Call("recover");await RefreshState();Runtime.Save();}
        catch{Runtime.Root=previous;throw;}
        archive=expanded=candidate="";programs.Items.Clear();databases.Items.Clear();copies.Items.Clear();await RefreshState();
    }
    async Task SelectNode(){var p=FileName("Выберите node.exe версии 24","Node.js (node.exe)|node.exe");if(p=="")return;
        if(!Runtime.SupportedNode(p))throw new Exception("Требуется Node.js 24 LTS.");var old=Runtime.Node;Runtime.Node=p;try{if(Runtime.Root!="")await RefreshState();Runtime.Save();}catch{Runtime.Node=old;throw;}}
    Task NodeInstaller(){
        var p=FileName("Выберите официальный подписанный MSI Node.js 24 x64 или нажмите «Отмена» для перехода на сайт","Windows Installer (*.msi)|*.msi");
        if(p==""){if(Confirm("Открыть официальный сайт Node.js для загрузки версии 24 LTS x64?"))Runtime.Open("https://nodejs.org/en/download");}
        else if(Confirm("Проверить подпись установщика Node.js и открыть его в Windows?"))return Runtime.InstallNode(p);
        return Done();
    }
    async Task RefreshState(){
        var s=await Runtime.Call("inspect");config=Runtime.Map(s,"config");props.SelectedObject=new Options(config);
        summary.MaximumSize=new Size(Math.Max(410,home.ClientSize.Width-50),0);summary.Text="РЕСТОВЕКТОР     "+Display(T(config,"version"))+"     ·     "+T(s,"state")+"\n\n"+
        "Пакет обновления     "+Display(candidate)+"\nАдрес     "+T(config,"origin")+"\nПрограмма     "+T(config,"program")+"\n"+
        "Обновление     "+Date(T(config,"lastUpdate"))+"\nПоследняя копия     "+Date(T(s,"lastBackup"))+"\n"+
        "Автозапуск     "+(Runtime.Boot?"Включён":"Выключен")+"\nДиагностика     "+T(s,"message");
    }
    async Task Operate(string op,object args=null){message.Text="Выполняется операция…";var r=await Runtime.Call(op,args);await RefreshState();message.Text=T(r,"message");}
    async Task SelectPackage(bool folder){string f=folder?Folder("Распакованная сборка РестоВектора"):FileName("Пакет обновления","ZIP (*.zip)|*.zip");if(f!="")await Package(f,folder);}
    async Task Package(string f,bool folder){var r=folder?await Runtime.Call("folder",new {folder=f}):await Runtime.Call("archive",new {zip=f});
        candidate=T(r,"version");archive=folder?"":f;expanded=folder?f:"";await RefreshState();message.Text="Проверен РестоВектор "+candidate+". Нажмите «"+(T(config,"version")==""?"Установить":"Обновить")+"».";tabs.SelectedIndex=0;}
    async Task Install(string op){if(candidate==""){await SelectPackage(false);if(candidate=="")return;}
        if(op=="install" && Rows(await Runtime.Call("discover"),"databases").Length>0 && !Confirm("Найдены существующие базы. Для перехода прежнего заведения выберите «Подключить существующую». Создать отдельную пустую установку?"))return;
        string action=op=="install"?"Установить отдельную программу с новой базой":"Обновить действующую программу с проверенной копией";
        if(!Confirm(action+" до "+candidate+"?\n\nБаза: "+T(config,"data")+"\nАдрес: "+T(config,"origin")))return;
        await Operate(op,new {zip=archive,folder=expanded,confirmFresh=true});}
    async Task RefreshCopies(){var r=await Runtime.Call("points");copies.Items.Clear();foreach(Dict d in Rows(r,"points"))copies.Items.Add(new Item(d,Date(T(d,"date"))+"    "+T(d,"version")+"    "+T(d,"kind")+"    "+T(d,"size")+" Б    "+(T(d,"verified")=="True"?"Проверена":"Повреждена")));}
    static Dict Choice(object item){if(!(item is Item))throw new Exception("Сначала выберите запись.");return ((Item)item).Values;}
    async Task Discover(){
        var r=await Runtime.Call("discover");await RefreshState();var opt=(Options)props.SelectedObject;var h=Runtime.Map(r,"hints");
        if(T(h,"origin")!="")opt.Origin=T(h,"origin");if(T(h,"bind")!="")opt.Bind=T(h,"bind");if(T(h,"cert")!="")opt.Cert=T(h,"cert");if(T(h,"key")!="")opt.Key=T(h,"key");if(T(h,"backups")!="")opt.Backups=T(h,"backups");props.Refresh();
        programs.Items.Clear();databases.Items.Clear();
        foreach(Dict d in Rows(r,"programs"))programs.Items.Add(new Item(d,T(d,"version")+"  ·  "+T(d,"path")));
        foreach(Dict d in Rows(r,"databases"))databases.Items.Add(DatabaseItem(d));
        found.Text="Выберите прежнюю программу и основную базу. Уточните адрес и пути на вкладке «Настройки» до подключения.";
        tabs.SelectedIndex=3;message.Text="Программ: "+programs.Items.Count+". Баз: "+databases.Items.Count+".";
    }
    static Item DatabaseItem(Dict d){return new Item(d,T(d,"name")+"  ·  сотрудников: "+T(d,"staff")+"  ·  "+T(d,"path")+(T(d,"test")=="True"?"  [тестовая]":""));}
    async Task AddFolder(bool program){var f=Folder(program?"Папка прежней программы":"Папка с core.sqlite");if(f=="")return;
        if(program){var d=await Runtime.Call("folder",new {folder=f});d["path"]=f;programs.SelectedIndex=programs.Items.Add(new Item(d,T(d,"version")+"  ·  "+f));}
        else{var d=await Runtime.Call("database",new {folder=f});databases.SelectedIndex=databases.Items.Add(DatabaseItem(d));}}
    async Task Adopt(){
        var p=Choice(programs.SelectedItem);var d=Choice(databases.SelectedItem);if(T(d,"test")=="True")throw new Exception("Выбрана экспериментальная база. Укажите основную рабочую базу.");
        var o=props.SelectedObject as Options;if(o==null)throw new Exception("Сначала выполните поиск установки.");
        o.Program=T(p,"path");o.Data=T(d,"path");if(o.Backups==T(config,"backups") && Directory.Exists(Path.Combine(o.Data,"backups")) && String.IsNullOrEmpty(Environment.GetEnvironmentVariable("RV_BACKUPS")))o.Backups=Path.Combine(o.Data,"backups");
        if(!Confirm("Подключить "+T(p,"version")+" и заведение «"+T(d,"name")+"»?\n\nПрограмма: "+o.Program+"\nБаза: "+o.Data+"\nКопии: "+o.Backups+"\nАдрес: "+o.Origin+"\nСертификат: "+o.Cert))return;
        await Operate("adopt",o.Args());tabs.SelectedIndex=0;
    }
    async Task Diagnose(){lastCheck=await Runtime.Call("diagnose");await RefreshState();message.Text=T(lastCheck,"message")+" "+T(lastCheck,"firewall");}
    async Task Export(){await Diagnose();using(var d=new SaveFileDialog{Filter="Текст (*.txt)|*.txt",FileName="sm-diagnostics.txt"})if(d.ShowDialog()==DialogResult.OK){
        var issues=Rows(lastCheck,"issues");var report="СМ — Диспетчер 1.0\r\n"+DateTimeOffset.Now+"\r\nРестоВектор "+T(config,"version")+"\r\nСервер: "+T(lastCheck,"state")+"\r\nВерсия ответа: "+Display(T(lastCheck,"health"))+"\r\nСхема SQLite: "+Display(T(lastCheck,"schema"))+"\r\nЗамечаний: "+issues.Length+"\r\n"+T(lastCheck,"firewall");
        foreach(var check in Runtime.Map(lastCheck,"checks"))report+="\r\n"+check.Key+" — "+check.Value;File.WriteAllText(d.FileName,report,Encoding.UTF8);message.Text="Диагностический отчёт сохранён.";}}
}
