param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference='Stop'
# Only for the disposable GitHub-hosted Windows runner. The app itself never creates accounts.
if($env:GITHUB_ACTIONS -ne 'true'){throw 'This test requires an isolated Actions runner'}
$user='Иван Тест '+[Guid]::NewGuid().ToString('N').Substring(0,6)
$pwdText=[Guid]::NewGuid().ToString('N')+'aZ7!'
$secure=ConvertTo-SecureString $pwdText -AsPlainText -Force
$account=New-LocalUser -Name $user -Password $secure
$task='SM-Hotfix-'+[Guid]::NewGuid().ToString('N')
try {
  $users=Get-LocalGroup -SID 'S-1-5-32-545'
  if(!(Get-LocalGroupMember $users | Where-Object SID -eq $account.SID)){Add-LocalGroupMember -Group $users -Member $account}
  $dir=Join-Path $env:PUBLIC $task
  $kit=Join-Path $dir 'Проверка сборки'
  $output=Join-Path $dir 'result'
  New-Item -ItemType Directory -Path $output -Force | Out-Null
  Expand-Archive -LiteralPath $Archive -DestinationPath $kit
  Copy-Item "$PSScriptRoot/first-launch.windows.cjs" $dir
  & icacls $dir /grant "*$($account.SID.Value):(OI)(CI)RX" | Out-Null
  if($LASTEXITCODE){throw 'Failed to grant read access to the disposable test kit'}
  & icacls $output /grant "*$($account.SID.Value):(OI)(CI)M" | Out-Null
  if($LASTEXITCODE){throw 'Failed to grant write access to the test report'}
  $report=Join-Path $output 'result.txt'
  $action=New-ScheduledTaskAction -Execute "$kit/node.exe" -Argument ('"{0}" "{1}" "{2}"' -f "$dir/first-launch.windows.cjs",$kit,$report) -WorkingDirectory $dir
  Register-ScheduledTask -TaskName $task -Action $action -User "$env:COMPUTERNAME\$user" -Password $pwdText -RunLevel Limited | Out-Null
  Start-ScheduledTask -TaskName $task
  for($i=0;$i -lt 100;$i++){if(Test-Path $report){break};Start-Sleep -Seconds 1}
  if(!(Test-Path $report)){throw "No standard-user report. Task result: $((Get-ScheduledTaskInfo $task).LastTaskResult)"}
  $result=Get-Content -Raw -Encoding UTF8 $report
  if(!$result.StartsWith('PASS ')){throw $result}
  Write-Output $result
}finally{
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  Remove-LocalUser -SID $account.SID
}
