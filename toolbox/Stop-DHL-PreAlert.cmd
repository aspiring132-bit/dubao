@echo off
setlocal
if not exist "%~dp0stop-local.ps1" (
  echo Required files are missing.
  echo Right-click the ZIP file, choose Extract All, then run this script from the extracted folder.
  echo Press any key to close this window.
  pause >nul
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-local.ps1"
set "exitCode=%ERRORLEVEL%"
echo.
if not "%exitCode%"=="0" (
  echo Stop failed. Error details are shown above.
) else (
  echo Stop command completed.
)
echo Press any key to close this window.
pause >nul
exit /b %exitCode%
