@echo off
title Moon Rider - Java server
cd /d "%~dp0java-server"
where java >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Java was not found on this computer.
  echo  Either run the server from Eclipse (see README.md), or install Java from https://adoptium.net
  echo  and then double-click this file again.
  echo.
  pause
  exit /b
)
echo.
echo  Starting the Moon Rider Java server... The game opens in your browser in a few seconds.
echo  KEEP THIS WINDOW OPEN while you play. Close it to stop the server.
echo.
start "" cmd /c "timeout /t 4 /nobreak >nul & start http://localhost:3000"
java -jar moonrider-server.jar ..\game 3000
pause
