@echo off
REM Starts Providence as a desktop app (dev mode). First run installs packages and compiles (a few minutes).
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org & pause & exit /b 1)
where cargo >nul 2>nul || (echo Rust is not installed. Run: winget install Rustlang.Rustup & pause & exit /b 1)
if not exist node_modules (
  echo Installing packages...
  call npm install || (pause & exit /b 1)
)
call npm run desktop
