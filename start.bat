@echo off
cd /d "%~dp0"
set PORT=8777

rem -- if server already running, just open the page
powershell -NoProfile -Command "try { (New-Object Net.Sockets.TcpClient).Connect('127.0.0.1', 8777); exit 0 } catch { exit 1 }"
if %errorlevel%==0 (
  start "" "http://127.0.0.1:%PORT%/index.html"
  exit /b
)

where python >nul 2>nul
if %errorlevel%==0 (
  start "ShiGuang Christmas Server" /min cmd /c "python -m http.server %PORT% --bind 127.0.0.1"
  goto opened
)

where py >nul 2>nul
if %errorlevel%==0 (
  start "ShiGuang Christmas Server" /min cmd /c "py -3 -m http.server %PORT% --bind 127.0.0.1"
  goto opened
)

where node >nul 2>nul
if %errorlevel%==0 (
  start "ShiGuang Christmas Server" /min cmd /c "npx --yes http-server -p %PORT% -a 127.0.0.1 -c-1"
  timeout /t 3 >nul
  goto opened
)

echo.
echo [ERROR] Python or Node.js not found.
echo Install Python 3 from https://www.python.org/
echo Remember to check "Add python.exe to PATH" during install.
echo.
pause
exit /b

:opened
timeout /t 2 >nul
start "" "http://127.0.0.1:%PORT%/index.html"
exit /b