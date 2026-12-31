@echo off
cd /d "%~dp0"
title Economic Report Influence Graph
echo ==================================================
echo   Economic Report Influence Graph - setup and run
echo ==================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js does not appear to be installed.
  echo.
  echo Install it from https://nodejs.org - take the "LTS" version,
  echo accept all the defaults, then run this file again.
  echo.
  pause
  exit /b 1
)

echo Node.js found:
node --version
echo.

REM Installs the exact versions recorded in package-lock.json, so a new release
REM of some package cannot break the graph. "npm ci" wipes node_modules itself.
REM To move to newer versions on purpose, run update-packages.bat.

if not exist package-lock.json (
  echo package-lock.json is missing. It lists the package versions known to work.
  echo Copy the newest one from the package-backups folder back here,
  echo rename it to package-lock.json, then run this file again.
  echo If there is no backup, run update-packages.bat to make a new one.
  echo.
  pause
  exit /b 1
)

echo Installing dependencies. This takes a couple of minutes.
echo If the graph is already running in another window, close that window first.
echo.
call npm ci --no-audit --no-fund --legacy-peer-deps
if errorlevel 1 (
  echo.
  echo ================================================
  echo  Install failed. Take a screenshot of this window.
  echo ================================================
  pause
  exit /b 1
)

echo.
echo Checking the seed data...
echo.
call npm run validate

echo.
echo ==================================================
echo   Starting the graph - your browser should open.
echo   Leave this window open. Close it to stop.
echo ==================================================
echo.
call npm run dev
pause
