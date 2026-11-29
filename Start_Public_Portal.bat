@echo off
cd /d "%~dp0"
setlocal
set "PY_CMD=python"
where python >nul 2>&1
if %errorlevel% neq 0 (
    if exist "C:\msys64\ucrt64\bin\python.exe" set "PY_CMD=C:\msys64\ucrt64\bin\python.exe"
)
echo Starting Hardened Public Grievance Web Portal (Citizens ^& Officials Only)...
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:8080/api/meta' -TimeoutSec 1; exit 0 } catch { exit 1 }"
if %errorlevel% neq 0 (
    start "Rural Public Portal" /min "%PY_CMD%" "%~dp0public_portal.py"
    timeout /t 1 /nobreak >nul
)
start "" "http://localhost:8080/"
endlocal
