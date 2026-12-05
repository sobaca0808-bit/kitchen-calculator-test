@echo off
setlocal
cd /d "%~dp0"
set "RV_DATA=%LOCALAPPDATA%\SintezMery\RestaurantTrial-1\Data"
set "RV_BACKUPS=%LOCALAPPDATA%\SintezMery\RestaurantTrial-1\Backups"
node.exe server\start.mjs backup
pause
