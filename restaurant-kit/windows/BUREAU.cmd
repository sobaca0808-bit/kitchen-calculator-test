@echo off
setlocal
cd /d "%~dp0"
node.exe server\serve-cookbook.mjs Bureau
pause
