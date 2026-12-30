@echo off
setlocal
if not exist "%~dp0start-local.ps1" (
  echo Required files are missing.
  echo Right-click the ZIP file, choose Extract All, then run this script from the extracted folder.
  echo Press any key to close this window.
  pause >nul
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-local.ps1"
set "exitCode=%ERRORLEVEL%"
echo.
if not "%exitCode%"=="0" (
  echo Start failed. Error details are shown above.
) else (
  echo Service is ready: http://127.0.0.1:8788/
)
echo Press any key to close this window.
pause >nul
exit /b %exitCode%
