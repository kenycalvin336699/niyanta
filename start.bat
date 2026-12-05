@echo off
rem Starts the shop. Double-click this file.
rem The first time it asks what you will sell. Close this window to stop the shop.
cd /d "%~dp0"

where py >nul 2>nul
if %errorlevel%==0 (
    py -3 app.py --open %*
    goto finished
)

where python >nul 2>nul
if %errorlevel%==0 (
    python app.py --open %*
    goto finished
)

echo Python was not found on this computer.
echo.
echo Please install Python 3.8 or newer from https://www.python.org/downloads/
echo and tick "Add Python to PATH" in the installer.
echo Then double-click start.bat again.

:finished
echo.
pause
