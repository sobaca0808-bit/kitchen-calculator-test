param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference="Stop"
$base=Join-Path $env:RUNNER_TEMP ("sm-private-"+[guid]::NewGuid())
$env:SM_DATA=Join-Path $base "data";$env:SM_ENV="test";$root=Join-Path $base "program"
$previous=(Get-Location).Path
try {
  Expand-Archive -LiteralPath $Archive -DestinationPath $root
  # The initial enrollment output is secret even in CI.
  $null=& "$root\windows\control.ps1" setup
  & "$root\windows\control.ps1" start
  & "$root\windows\control.ps1" health
  $api=Invoke-RestMethod "http://127.0.0.1:8422/v1/health";if($api.status -ne 'ok'){throw 'API not ready'}
  $gate=Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:8423/";if (!$gate.Content.Contains('id="activate"')){throw 'Missing activation'}
  $p=Get-Content "$env:SM_DATA\client\trust.json" -Raw | ConvertFrom-Json
  if ($p.product -ne "kitchen-bureau" -or $p.environment -ne "test"){throw "Incomplete client binding"}
  & "$root\windows\control.ps1" stop
} finally {
  if(Test-Path "$env:SM_DATA\service.pid"){& "$root\windows\control.ps1" stop}
  Set-Location -LiteralPath $previous
  if(Test-Path $base){Remove-Item $base -Recurse -Force}
}
