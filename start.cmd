@echo off
setlocal
cd /d "%~dp0"
title CodexMaster
set "NODE=node.exe"
if exist "%USERPROFILE%\nodejs\node.exe" set "NODE=%USERPROFILE%\nodejs\node.exe"
if exist "%~dp0node.exe" set "NODE=%~dp0node.exe"
if exist "%~dp0relay.cjs" (
  "%NODE%" "%~dp0relay.cjs" --open
) else (
  "%NODE%" "%~dp0dist\relay.cjs" --open
)
if errorlevel 1 pause
