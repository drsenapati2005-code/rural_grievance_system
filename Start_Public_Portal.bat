@echo off
cd /d "%~dp0"
setlocal
set "PY_CMD="
python -c "import http.server" >nul 2>&1 && set "PY_CMD=python"
if not defined PY_CMD if exist "C:\msys64\ucrt64\bin\python.exe" "C:\msys64\ucrt64\bin\python.exe" -c "import http.server" >nul 2>&1 && set "PY_CMD=C:\msys64\ucrt64\bin\python.exe"
if not defined PY_CMD if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" -c "import http.server" >nul 2>&1 && set "PY_CMD=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not defined PY_CMD if exist "%USERPROFILE%\.local\bin\python3.14.exe" "%USERPROFILE%\.local\bin\python3.14.exe" -c "import http.server" >nul 2>&1 && set "PY_CMD=%USERPROFILE%\.local\bin\python3.14.exe"
if not defined PY_CMD goto :no_python

echo Starting Hardened Public Grievance Web Portal (Citizens ^& Officials Only)...
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:8080/api/meta' -TimeoutSec 1; exit 0 } catch { exit 1 }"
if not errorlevel 1 goto :open_public_portal

start "Rural Public Portal" /min "%PY_CMD%" "%~dp0public_portal.py"
powershell -NoProfile -Command "for ($i=0; $i -lt 24; $i++) { try { $null = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:8080/api/meta' -TimeoutSec 1; exit 0 } catch { Start-Sleep -Milliseconds 250 } }; exit 1"
if errorlevel 1 goto :public_failed

:open_public_portal
start "" "http://localhost:8080/"
endlocal
exit /b 0

:no_python
echo [ERROR] Python 3 was not found. Please install Python 3 or MSYS2 UCRT64 Python.
pause
endlocal
exit /b 1

:public_failed
echo [ERROR] Public Portal server failed to respond on http://localhost:8080/
pause
endlocal
exit /b 1
