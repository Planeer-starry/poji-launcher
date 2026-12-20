@echo off
setlocal
cd /d "%~dp0"

rem Restart any existing Poji server so it always runs in this desktop session.
powershell -NoProfile -Command "$c=Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue; if($c){ Stop-Process -Id $c[0].OwningProcess -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800 }" >nul 2>nul

set "PYTHON_EXE="
set "PYTHON_ARGS="
if exist "%~dp0runtime\python\python.exe" (
  set "PYTHON_EXE=%~dp0runtime\python\python.exe"
)
if not defined PYTHON_EXE (
  where python >nul 2>nul
  if not errorlevel 1 set "PYTHON_EXE=python"
)
if not defined PYTHON_EXE (
  where py >nul 2>nul
  if not errorlevel 1 (
    set "PYTHON_EXE=py"
    set "PYTHON_ARGS=-3"
  )
)
if not defined PYTHON_EXE (
  echo [ERROR] Python 3.10 or newer was not found, and the bundled runtime is missing.
  echo Reinstall Python and enable "Add Python to PATH".
  pause
  exit /b 1
)

"%PYTHON_EXE%" %PYTHON_ARGS% -c "import sys" >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python was found but could not start.
  pause
  exit /b 1
)

echo Starting Poji launcher...
"%PYTHON_EXE%" %PYTHON_ARGS% app.py
if errorlevel 1 (
  echo.
  echo Poji launcher stopped with an error. See the message above.
  pause
)