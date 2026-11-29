@echo off
cd /d "%~dp0"
setlocal
set "PY_CMD="
python -c "import http.server" >nul 2>&1 && set "PY_CMD=python"
if not defined PY_CMD if exist "C:\msys64\ucrt64\bin\python.exe" "C:\msys64\ucrt64\bin\python.exe" -c "import http.server" >nul 2>&1 && set "PY_CMD=C:\msys64\ucrt64\bin\python.exe"
if not defined PY_CMD if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" -c "import http.server" >nul 2>&1 && set "PY_CMD=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not defined PY_CMD if exist "%USERPROFILE%\.local\bin\python3.14.exe" "%USERPROFILE%\.local\bin\python3.14.exe" -c "import http.server" >nul 2>&1 && set "PY_CMD=%USERPROFILE%\.local\bin\python3.14.exe"
if not defined PY_CMD goto :no_python

echo Starting Gram Panchayat Portal with live folder record ledger...
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8765/api/state' -TimeoutSec 1; exit 0 } catch { exit 1 }"
if not errorlevel 1 goto :open_portal

start "Rural Grievance Folder Sync" /min "%PY_CMD%" "%~dp0portal_server.py"
powershell -NoProfile -Command "for ($i=0; $i -lt 24; $i++) { try { $null = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8765/api/state' -TimeoutSec 1; exit 0 } catch { Start-Sleep -Milliseconds 250 } }; exit 1"
if errorlevel 1 goto :bridge_failed

:open_portal
start "" "http://127.0.0.1:8765/admin_index.html"
endlocal
exit /b 0

:no_python
echo [ERROR] Python 3 was not found. Please install Python 3 or MSYS2 UCRT64 Python.
pause
endlocal
exit /b 1

:bridge_failed
echo [ERROR] Local Portal bridge failed to respond on http://127.0.0.1:8765/
pause
endlocal
exit /b 1

