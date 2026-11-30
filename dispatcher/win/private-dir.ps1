$ErrorActionPreference = 'Stop'
$dir = $env:SM_PRIVATE_PATH
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true,$false)
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl.SetOwner($user)
foreach ($sid in @($user.Value,'S-1-5-18','S-1-5-32-544') | Select-Object -Unique) {
    $id = New-Object System.Security.Principal.SecurityIdentifier($sid)
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($id,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
    $acl.AddAccessRule($rule)
}
[System.IO.Directory]::CreateDirectory($dir,$acl) | Out-Null
