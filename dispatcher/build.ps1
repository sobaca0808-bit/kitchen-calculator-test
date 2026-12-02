param([string]$Out = (Join-Path $PSScriptRoot 'out'))
$ErrorActionPreference='Stop'
$base=Join-Path $Out 'SM-Dispatcher-1.0.0-win-x64'
if(Test-Path $base){throw 'Choose an empty output directory'}
New-Item $base -ItemType Directory -Force | Out-Null
foreach ($dir in 'engine','profiles'){Copy-Item (Join-Path $PSScriptRoot $dir) -Destination $base -Recurse}
$win=New-Item (Join-Path $base 'win') -ItemType Directory
Copy-Item (Join-Path $PSScriptRoot 'win\*.ps1') -Destination $win
Copy-Item (Join-Path $PSScriptRoot 'README.md') -Destination $base
Copy-Item (Join-Path $PSScriptRoot 'tests\packages') -Destination $base -Recurse
$csc = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$exe=Join-Path $base 'SM-Dispatcher.exe'
& $csc /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll "/win32icon:$PSScriptRoot\win\dispatcher.ico" "/out:$exe" "$PSScriptRoot\win\Dashboard.cs" "$PSScriptRoot\win\Runtime.cs"
if ($LASTEXITCODE -ne 0) {throw 'C# build failed'}
$p=Start-Process $exe -ArgumentList '--gui-smoke' -Wait -PassThru
if($p.ExitCode -ne 0){$log=Join-Path ([IO.Path]::GetTempPath()) 'SM-Dispatcher-smoke.txt';if(Test-Path $log){Get-Content $log};throw 'Dashboard launch failed'}
$zip="$base.zip"
Compress-Archive -LiteralPath $base -DestinationPath $zip
((Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant()+'  '+[IO.Path]::GetFileName($zip)) | Out-File -Encoding ascii "$zip.sha256"
