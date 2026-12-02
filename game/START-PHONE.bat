@echo off
title Moon Rider AR - Phone (back camera)
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js is not installed. Install the LTS version from https://nodejs.org ,
  echo  restart the laptop, then double-click this file again.
  pause
  exit /b
)
if not exist node_modules (
  echo  First run: installing packages. This takes 1-5 minutes...
  call npm install --legacy-peer-deps --ignore-scripts --no-audit --no-fund
  if errorlevel 1 (
    echo  Installing failed. Check your internet connection and try again.
    pause
    exit /b
  )
)
echo.
echo  If Windows Firewall asks about Node.js, tick "Private networks" and click Allow.
echo  KEEP THIS WINDOW OPEN while you play.
call npm run start:phone
pause
