@echo off
setlocal
cd /d "%~dp0"
curl.exe --silent --fail --max-time 1 "http://localhost:8765/health" >nul 2>&1
if errorlevel 1 (
  start "Pulseboard monitor" powershell.exe -NoProfile -NoExit -ExecutionPolicy Bypass -File "%~dp0monitor.ps1"
)
for /L %%i in (1,1,20) do (
  curl.exe --silent --fail --max-time 1 "http://localhost:8765/health" >nul 2>&1
  if not errorlevel 1 goto ready
  powershell.exe -NoProfile -Command "Start-Sleep -Milliseconds 500" >nul 2>&1
)
echo Pulseboard could not start on http://localhost:8765/.
echo Check the Pulseboard monitor PowerShell window for the startup error.
pause
exit /b 1
:ready
start "" "http://localhost:8765/"
endlocal