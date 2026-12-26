@echo off
setlocal
set "REPO_ROOT=%~dp0..\.."
set "EXE_PATH=%REPO_ROOT%\dist\win-unpacked\Orca.exe"
set "USER_DATA=%LOCALAPPDATA%\OrcaForkUserData"

if not exist "%EXE_PATH%" (
  echo [Orca Fork] Portable binary not found:
  echo   %EXE_PATH%
  echo Run .\scripts\fork\build-portable.ps1 -SkipInstall first.
  pause
  exit /b 1
)

if not exist "%USER_DATA%" mkdir "%USER_DATA%"
set "ORCA_USER_DATA_PATH=%USER_DATA%"
start "" "%EXE_PATH%" --user-data-dir="%USER_DATA%"
endlocal
