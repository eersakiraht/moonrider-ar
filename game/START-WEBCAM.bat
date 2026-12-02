@echo off
title Moon Rider - Webcam Edition
cd /d "%~dp0"
echo.
echo  ===================================================
echo     MOON RIDER - WEBCAM EDITION
echo  ===================================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js is not installed.
  echo  Install the LTS version from https://nodejs.org , restart the laptop,
  echo  then double-click this file again.
  echo.
  pause
  exit /b
)
if not exist node_modules (
  echo  First run: installing packages. This takes 1-5 minutes...
  echo.
  call npm install --legacy-peer-deps --ignore-scripts --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo  Installing failed. Check your internet connection and try again.
    pause
    exit /b
  )
)
echo.
echo  Starting the game... The browser will open at http://localhost:3000
echo  KEEP THIS WINDOW OPEN while you play. Close it to stop the game.
echo.
start "" cmd /c "timeout /t 25 /nobreak >nul & start http://localhost:3000"
call npm run start:webcam
pause
