@echo off
:: Rotate VADE Agent token in DPAPI LocalMachine storage.
title VADE Agent - rotate token
net session >nul 2>&1
if errorlevel 1 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0rotate-token.ps1" %*
pause
