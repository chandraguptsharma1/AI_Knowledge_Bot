@echo off
title The Knowledge Tales - Studio Launcher
cd /d "%~dp0"
echo ========================================================================
echo Starting The Knowledge Tales Studio...
echo ========================================================================
node scripts\start-all.mjs
if %ERRORLEVEL% NEQ 0 (
  echo.
  echo [ERROR] Process exited with code %ERRORLEVEL%
  pause
)
