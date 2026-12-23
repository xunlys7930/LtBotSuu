@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if exist "runtime\node.exe" set "PATH=%~dp0runtime;%PATH%"
title QQ Bot - One Click
powershell.exe -NoLogo -NoProfile -NonInteractive -File "%~dp0scripts\ensure-napcat.ps1"
if errorlevel 1 echo [NapCat] Please check the login window. The panel will still open.
node src/main.ts --open
if errorlevel 1 pause
