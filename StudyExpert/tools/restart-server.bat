@echo off
setlocal enabledelayedexpansion
set PORT=8787

echo Stopping any process listening on port %PORT% ...
set FOUND=0
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
    echo   killing PID %%P
    taskkill /PID %%P /F >nul 2>&1
    set FOUND=1
)
if "%FOUND%"=="0" (
    echo   nothing was listening on port %PORT%
)

timeout /t 1 /nobreak >nul

echo Starting decrypt server on port %PORT% ...
cd /d "%~dp0"
start "StudyExpertII Decrypt Server" cmd /k node decrypt-server.js %PORT%

echo Done. Open http://localhost:%PORT%/index.html
endlocal
