@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if exist "runtime\node.exe" set "PATH=%~dp0runtime;%PATH%"
node --disable-warning=ExperimentalWarning scripts/migrate.ts --export
pause
