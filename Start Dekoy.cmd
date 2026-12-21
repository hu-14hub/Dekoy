@echo off
cd /d "%~dp0"
if /i not "%~1"=="--browser" if exist "DEKOY.exe" (
 start "" "%~dp0DEKOY.exe"
 exit /b
)
node serve.cjs --open
if errorlevel 1 pause
