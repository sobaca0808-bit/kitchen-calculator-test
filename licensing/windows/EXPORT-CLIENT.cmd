@echo off
powershell.exe -NoProfile -File "%~dp0windows\control.ps1" client
if errorlevel 1 echo Failed. See START.txt
pause
