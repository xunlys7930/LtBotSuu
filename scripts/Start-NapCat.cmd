@echo off
setlocal
title NapCat - QQ bot login
set "NAPCAT_WORKDIR=%~dp0napcat"
set "NAPCAT_QQ_DATA_DIR=%~dp0qq-data"
set "NAPCAT_QUICK_ACCOUNT="
set "NAPCAT_QUICK_PASSWORD="
set "NAPCAT_QUICK_PASSWORD_MD5="
set "NAPCAT_WEBUI_SECRET_KEY="
set "NAPCAT_WEBUI_PREFERRED_PORT="
set "OPENAI_API_KEY="
set "ONEBOT_TOKEN="
call "%~dp0napcat.bat"
if errorlevel 1 pause
