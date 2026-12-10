'use strict';
// Run from the extracted kit under a disposable member of the local Users group.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {spawn,spawnSync} = require('node:child_process');
const [kit, report] = process.argv.slice(2);
const env = {...process.env, PSExecutionPolicyPreference: 'Restricted'};
delete env.SM_SYSTEM_ROOT;
const launch = path.join(kit, 'system-kit', 'launch.mjs');
const pwsh = path.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
function run(exe,args,extra) {
  const result=spawnSync(exe,args,{env:{...env,...extra},encoding:'utf8',timeout:45000,windowsHide:true});
  if(result.error)throw result.error;
  return result;
}
function ok(exe,args,extra){
  const r=run(exe,args,extra);
  assert.equal(r.status,0,r.stderr);return r.stdout.trim();
}
function verifyAcl(dir){
  ok(pwsh,['-NoProfile','-NonInteractive','-Command',[
    "$ErrorActionPreference='Stop'",
    "$acl=Get-Acl -LiteralPath $env:SM_CHECK_PATH",
    "if(!$acl.AreAccessRulesProtected){throw 'Inheritance enabled'}",
    "$user=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
    "$rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))",
    "$expected=@($user,'S-1-5-18','S-1-5-32-544')|Sort-Object",
    "if(Compare-Object $expected @($rules|% {$_.IdentityReference.Value}|Sort-Object)){throw 'Unexpected trustees'}",
    "foreach($r in $rules){if($r.IsInherited -or $r.AccessControlType -ne 'Allow' -or $r.FileSystemRights -ne 'FullControl' -or [int]$r.InheritanceFlags -ne 3){throw 'Invalid ACL'}}"
  ].join(';')],{SM_CHECK_PATH:dir});
}
(async()=>{
  // Start-Process -Credential loads the chosen profile but inherits the runner's environment.
  // Read the actual token and its registered profile, as for a normal interactive logon.
  const profile=JSON.parse(ok(pwsh,['-NoProfile','-Command',[
    '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
    '$id=[Security.Principal.WindowsIdentity]::GetCurrent()',
    "$dir=(Get-ItemProperty ('HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList\\'+$id.User.Value)).ProfileImagePath",
    '@{name=$id.Name;dir=$dir}|ConvertTo-Json -Compress'
  ].join(';')]));
  env.USERNAME=profile.name.split('\\').pop();
  env.USERPROFILE=profile.dir;
  env.LOCALAPPDATA=path.join(profile.dir,'AppData','Local');
  env.APPDATA=path.join(profile.dir,'AppData','Roaming');
  env.TEMP=env.TMP=path.join(env.LOCALAPPDATA,'Temp');
  fs.mkdirSync(env.TEMP,{recursive:true});
  const root=path.join(env.LOCALAPPDATA,'SintezMery','System-1');
  assert.match(env.USERNAME,/[А-Яа-я]/);
  assert.match(env.LOCALAPPDATA,/[А-Яа-я]/);assert.ok(env.LOCALAPPDATA.includes(' '));
  assert.match(kit,/[А-Яа-я]/);assert.ok(kit.includes(' '));
  const admin=ok(pwsh,['-NoProfile','-Command','([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)']);
  assert.equal(admin,'False');
  assert.equal(ok(pwsh,['-NoProfile','-Command','Get-ExecutionPolicy']),'Restricted');
  assert.equal(fs.existsSync(root),false);
  // Reproduce the exact previous helper invocation without touching the actual data path.
  const baseline=run(pwsh,['-NoProfile','-NonInteractive','-File',path.join(kit,'dispatcher','win','private-dir.ps1')],
    {SM_PRIVATE_PATH:path.join(env.TEMP,'Контроль старой версии')});
  assert.notEqual(baseline.status,0);
  assert.match(baseline.stderr,/PSSecurityException|UnauthorizedAccess/);
  const windows=[];
  async function openWindow(){
    const child=spawn(path.join(kit,'Sintez-Mery.exe'),[],{cwd:kit,env,stdio:'ignore'});
    windows.push(child);
    for(let n=0;n<100;n++){
      if(child.exitCode!==null)throw Error('Launcher exited before startup: '+child.exitCode);
      try{
        const {origin}=JSON.parse(fs.readFileSync(path.join(root,'network.json'),'utf8'));
        const url=origin+'/bureau/';
        const response=await fetch(url,{signal:AbortSignal.timeout(1000)});
        if(response.ok && (await response.text()).includes('data-system="1"'))return url;
      }catch{}
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    throw Error('Native launcher did not open the extracted Bureau');
  }
  let started=false;
  try{
    const url=await openWindow();started=true;
    assert.equal((await fetch(url)).status,200);
    verifyAcl(root);verifyAcl(path.join(root,'Config','SM-Dispatcher'));
    const network=fs.readFileSync(path.join(root,'network.json'),'utf8');
    const marker=path.join(root,'маркер проверки.txt');fs.writeFileSync(marker,'первый запуск',{flag:'wx'});
    ok(process.execPath,[launch,'stop']);started=false;
    assert.equal(await openWindow(),url);started=true;
    assert.equal((await fetch(url)).status,200);
    assert.equal(fs.readFileSync(marker,'utf8'),'первый запуск');
    assert.equal(fs.readFileSync(path.join(root,'network.json'),'utf8'),network);
    verifyAcl(root);
    const unsafe=fs.mkdtempSync(path.join(env.TEMP,'Слабые права '));
    const denied=run(process.execPath,[launch,'status'],{SM_SYSTEM_ROOT:unsafe});
    assert.notEqual(denied.status,0);
    assert.ok(denied.stderr.includes(unsafe) && /HRESULT 0x[0-9A-F]{8}/.test(denied.stderr),denied.stderr);
    assert.equal(fs.existsSync(path.join(unsafe,'network.json')),false);
  }finally{
    for(const child of windows)child.kill();
    if(started)ok(process.execPath,[launch,'stop']);
  }
  fs.writeFileSync(report,'PASS standard user; Cyrillic profile and program paths with spaces; previous Restricted failure; first and second launch; protected ACL; retained data; diagnostic');
})().catch(err=>{fs.writeFileSync(report,err.stack);process.exitCode=1});
