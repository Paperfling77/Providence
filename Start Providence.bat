@echo off
REM Opens Providence. Rebuilds the app first only if the code has changed (see scripts\launch.ps1).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\launch.ps1"
