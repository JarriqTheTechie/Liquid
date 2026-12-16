@echo off
setlocal DisableDelayedExpansion
set "runtime=Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
for %%K in ("HKLM\SOFTWARE\WOW6432Node\%runtime%" "HKCU\Software\%runtime%") do (
  for /f "tokens=3" %%V in ('reg query "%%~K" /v pv /reg:64 2^>nul ^| findstr /i "REG_SZ"') do (
    if not "%%V"=="0.0.0.0" goto launch
  )
)
echo Liquid requires the Microsoft Edge WebView2 Runtime.
echo Install the Evergreen Standalone Installer for Windows x64, then reopen Liquid.
echo https://developer.microsoft.com/microsoft-edge/webview2/
pause
exit /b 1
:launch
start "" /D "%~dp0." "%~dp0Liquid.exe" %*
exit /b %errorlevel%
