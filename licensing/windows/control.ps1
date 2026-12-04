param([ValidateSet("setup","start","stop","health","autostart","backup","restore","schedule","nightly","client")][string]$Action="setup")
$ErrorActionPreference="Stop"
$root=Split-Path $PSScriptRoot; Set-Location $root
if (!$env:SM_ENV) {$env:SM_ENV="test"}
if ($env:SM_ENV -notin @("production","test")) {throw "Unknown environment"}
if (!$env:SM_DATA) {$env:SM_DATA=Join-Path $env:LOCALAPPDATA ("SintezMery\Licensing\"+$env:SM_ENV)}
$node=Join-Path $root "node.exe"; $task="SM-Licensing-"+$env:SM_ENV
function Invoke-SmLicensingCli([string[]]$Arguments){ & $node "$root\cli.mjs" @Arguments; if ($LASTEXITCODE -ne 0){throw "Operation failed ($LASTEXITCODE)"} }
function PrivateDir($path){
  New-Item -ItemType Directory -Force $path | Out-Null
  $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  & icacls.exe $path /inheritance:r /grant:r ("*"+$sid+":(OI)(CI)F") "*S-1-5-18:(OI)(CI)F" | Out-Null
  if ($LASTEXITCODE -ne 0){throw "Cannot protect local directory"}
}
function SecretPlain($value){$c=New-Object Management.Automation.PSCredential("local",$value);return $c.GetNetworkCredential().Password}
function ScheduledAction($mode){
  if ($root.Contains('"') -or $PSCommandPath.Contains('"')) {throw "Invalid path"}
  New-ScheduledTaskAction -Execute "powershell.exe" -Argument ('-NoProfile -File "'+$PSCommandPath+'" '+$mode) -WorkingDirectory $root
}
$pidFile=Join-Path $env:SM_DATA "service.pid"
switch ($Action){
  "setup" {
    PrivateDir $env:SM_DATA
    if (!(Test-Path "$env:SM_DATA\config.json")){Invoke-SmLicensingCli @("init")}
    Invoke-SmLicensingCli @("provision")
    Write-Host "Setup finished. Keep the password and MFA recovery codes separately. Run START.cmd."
  }
  "start" {
    $conf=Get-Content "$env:SM_DATA\config.json" -Raw | ConvertFrom-Json
    $existing=Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $conf.adminPort -State Listen -ErrorAction SilentlyContinue
    if ($existing){Invoke-SmLicensingCli @("health");return}
    $p=Start-Process $node -ArgumentList ('"'+$root+'\server.mjs"') -WorkingDirectory $root -WindowStyle Hidden -PassThru
    try {
      $ready=$false
      for ($i=0;$i -lt 20;$i++) {Start-Sleep -Milliseconds 250; if($p.HasExited){throw "Server exited"};try {$r=Invoke-RestMethod ($conf.apiOrigin+"/v1/health") -TimeoutSec 1;if ($r.status -eq "ok") {$ready=$true;break}}catch{}}
      if (!$ready){throw "Server did not become ready"}
      $p.Id | Set-Content $pidFile; Write-Host $conf.adminOrigin $conf.appOrigin
    }catch{if (!$p.HasExited){$p.Kill()};throw}
  }
  "stop" {
    if (!(Test-Path $pidFile)){return}
    $p=Get-CimInstance Win32_Process -Filter ("ProcessId="+[int](Get-Content $pidFile))
    if ($p -and $p.ExecutablePath -eq $node -and $p.CommandLine.Contains($root+"\server.mjs")){Stop-Process -Id $p.ProcessId -ErrorAction Stop}
    Remove-Item $pidFile
  }
  "client" {
    $target=Join-Path ([Environment]::GetFolderPath("Desktop")) ("SM-Kitchen-Bureau-"+(Get-Date -Format "yyyyMMdd-HHmmss")+".zip")
    if (!(Test-Path "$env:SM_DATA\client\trust.json")){throw "Run SETUP first"}
    Compress-Archive -Path "$env:SM_DATA\client\*" -DestinationPath $target
    Write-Host $target
    Get-FileHash $target -Algorithm SHA256
  }
  "health" {Invoke-SmLicensingCli @("health")}
  "autostart" {
    if($env:SM_ENV -ne 'test' -or $env:SM_DATA -ne (Join-Path $env:LOCALAPPDATA "SintezMery\Licensing\test")){throw "Configure a dedicated scheduled task for a custom environment"}
    Register-ScheduledTask -TaskName $task -Action (ScheduledAction "start") -Trigger (New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)) -Description "SM local licensing at user sign-in"
  }
  "backup" {$target=Read-Host "Backup directory";$env:SM_BACKUP_PASSWORD=SecretPlain (Read-Host "Database passphrase (16+ characters)" -AsSecureString);$env:SM_KEY_PASSWORD=SecretPlain (Read-Host "Separate keys passphrase (16+ characters)" -AsSecureString);Invoke-SmLicensingCli @("backup",$target)}
  "restore" {$source=Read-Host "Backup directory containing database.sm and keys.sm";$env:SM_BACKUP_PASSWORD=SecretPlain (Read-Host "Database passphrase" -AsSecureString);$env:SM_KEY_PASSWORD=SecretPlain (Read-Host "Keys passphrase" -AsSecureString);Invoke-SmLicensingCli @("restore",$source);Invoke-SmLicensingCli @("provision")}
  "schedule" {
    if ($env:SM_ENV -ne 'test' -or $env:SM_DATA -ne (Join-Path $env:LOCALAPPDATA "SintezMery\Licensing\test")){throw "Configure a dedicated scheduled task for a custom environment"}
    $target=Read-Host "External backup directory";if(![IO.Path]::IsPathRooted($target)){throw "Absolute path required"}
    @{target=$target;db=(Read-Host "Database passphrase (16+)" -AsSecureString | ConvertFrom-SecureString);keys=(Read-Host "Separate keys passphrase (16+)" -AsSecureString | ConvertFrom-SecureString)} | ConvertTo-Json | Set-Content "$env:SM_DATA\schedule.json"
    Register-ScheduledTask -TaskName ($task+"-backup") -Action (ScheduledAction "nightly") -Trigger (New-ScheduledTaskTrigger -Daily -At 2am)
  }
  "nightly" {$opt=Get-Content "$env:SM_DATA\schedule.json" -Raw | ConvertFrom-Json;$env:SM_BACKUP_PASSWORD=SecretPlain (ConvertTo-SecureString $opt.db);$env:SM_KEY_PASSWORD=SecretPlain (ConvertTo-SecureString $opt.keys);Invoke-SmLicensingCli @("backup",$opt.target)}
}
