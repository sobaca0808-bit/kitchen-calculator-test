param([ValidateSet('Enable','Disable')][string]$Mode)
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$name = 'SintezMery-Dispatcher-' + $identity.User.Value
if ($Mode -eq 'Enable') {
    $exe = Join-Path (Split-Path $PSScriptRoot) 'SM-Dispatcher.exe'
    $action = New-ScheduledTaskAction -Execute $exe -Argument '--boot' -WorkingDirectory (Split-Path $exe)
    $principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType S4U -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $name -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $principal -Settings $settings -Force | Out-Null
} elseif (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
}
'OK'
