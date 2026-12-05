@echo off
setlocal
cd /d "%~dp0"
set "RV_DATA=%LOCALAPPDATA%\SintezMery\RestaurantTrial-1\Data"
set "RV_BACKUPS=%LOCALAPPDATA%\SintezMery\RestaurantTrial-1\Backups"
set "RV_ORIGIN=http://127.0.0.1:8795"
set "RV_BIND=127.0.0.1"
if not exist "%RV_DATA%\demo-access.txt" (
  node.exe server\start.mjs trial-demo
  if errorlevel 1 goto failed
)
echo http://127.0.0.1:8795
echo Accounts: "%RV_DATA%\demo-access.txt"
node.exe server\start.mjs serve
if not errorlevel 1 exit /b 0
:failed
echo See START-RU.md
pause
exit /b 1
