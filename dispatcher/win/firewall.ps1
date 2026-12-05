$ErrorActionPreference = 'Stop'
$rules = Get-NetFirewallRule -PolicyStore ActiveStore -Enabled True -Direction Inbound
$ports = $rules | Get-NetFirewallPortFilter | Where-Object {
    ($_.Protocol -in 'TCP','6','Any') -and ($_.LocalPort -contains $env:SM_PORT)
} | Get-NetFirewallRule
$apps = $rules | Get-NetFirewallApplicationFilter | Where-Object {
    $_.Program -and [Environment]::ExpandEnvironmentVariables($_.Program) -eq $env:SM_NODE_PATH
} | Get-NetFirewallRule
$matches = @(@($ports) + @($apps) | Where-Object { $_ } | Sort-Object Name -Unique)
@{profiles=@(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object Enabled).Count;
allow=@($matches | Where-Object Action -eq Allow).Count;
block=@($matches | Where-Object Action -eq Block).Count} | ConvertTo-Json -Compress
