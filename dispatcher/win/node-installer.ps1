$ErrorActionPreference = 'Stop'
$p = Get-Item -LiteralPath $env:SM_NODE_INSTALLER
if ($p.Name -notmatch '^node-v24\.[0-9]+\.[0-9]+-x64\.msi$') { throw 'Expected official Node.js 24 x64 MSI' }
$s = Get-AuthenticodeSignature -LiteralPath $p.FullName
if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch '(CN|O)=OpenJS Foundation(,|$)') { throw 'Untrusted installer' }
$r = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\msiexec.exe') -ArgumentList ('/i "' + $p.FullName + '"') -PassThru -Wait
if ($r.ExitCode -notin 0,3010) { throw 'Installer did not complete' }
'OK'
