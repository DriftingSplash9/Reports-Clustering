@echo off
cd /d "%~dp0"
title Update packages

REM Moves the graph's packages to newer versions, within the ranges allowed by
REM package.json. setup-and-run.bat never does this; it reinstalls the versions
REM in package-lock.json. The old package-lock.json is saved first.
REM three-forcegraph is held at 1.43.4 in package.json on purpose: 1.44.9
REM crashes on load and leaves a blank page (2026-12-29).

echo This gets newer versions of the packages the graph uses.
echo Close the graph window first if it is running.
echo.
echo Press Ctrl+C to cancel, or
pause
echo.

if not exist package-lock.json goto update

set "STAMP="
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd-HHmmss"') do set "STAMP=%%i"
if not defined STAMP goto backupfailed
if not exist package-backups mkdir package-backups
set "BACKUP=package-backups\package-lock-%STAMP%.json"
copy /y package-lock.json "%BACKUP%" >nul
if errorlevel 1 goto backupfailed
echo Saved the current versions to %BACKUP%
echo.

:update
call npm update --no-audit --no-fund --legacy-peer-deps
if errorlevel 1 goto updatefailed

echo.
echo Checking the data and code...
echo.
call npm run validate
if errorlevel 1 goto checkfailed
call npm run check
if errorlevel 1 goto checkfailed

echo.
echo ==================================================
echo   Updated. Now open run.bat and look at the graph:
echo   these checks cannot see a blank page.
goto undo

:checkfailed
echo.
echo ==================================================
echo   Updated, but a check failed. See the errors above.
goto undo

:updatefailed
echo.
echo ==================================================
echo   The update failed. Take a screenshot of this window.
goto undo

:undo
if defined BACKUP (
  echo.
  echo   To go back to the old versions:
  echo     1. Copy %BACKUP%
  echo        into this folder, over package-lock.json
  echo     2. Run setup-and-run.bat
)
echo ==================================================
echo.
pause
exit /b 0

:backupfailed
echo Could not save a backup, so nothing was updated.
echo.
pause
exit /b 1
