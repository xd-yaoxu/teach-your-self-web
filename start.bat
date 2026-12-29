@echo off
chcp 65001 >nul
title Teach Your Self Web (http://127.0.0.1:8000)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
if errorlevel 1 (
    echo.
    echo Server exited with an error. Press any key to close...
    pause >nul
)
