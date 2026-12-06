@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js。请先安装 Node.js 18 或更新版本：https://nodejs.org/
  pause
  exit /b 1
)
title NovelReader
set "OPEN_ARG=--open"
:run
node app\server.js %OPEN_ARG% --managed-restart %*
if "%ERRORLEVEL%"=="75" (
  echo.
  echo [NovelReader] 正在应用更新并自动重启...
  set "OPEN_ARG="
  goto run
)
if errorlevel 1 pause
