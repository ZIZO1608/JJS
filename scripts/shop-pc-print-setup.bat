@echo off
:: JJ's ERP - one-time print setup for a shop PC (double-click it, then restart Chrome / Edge).
:: Chrome and Edge will never print the date, page title, web address or "1/1" on receipts:
:: the "Headers and footers" option is switched off and locked (an official browser policy).
:: To undo: run it with the word  undo  after it (shop-pc-print-setup.bat undo).

set ACTION=add
if /i "%~1"=="undo" set ACTION=delete

for %%K in ("Software\Policies\Google\Chrome" "Software\Policies\Microsoft\Edge") do (
  if "%ACTION%"=="add" (
    reg add "HKCU\%%~K" /v PrintHeaderFooter /t REG_DWORD /d 0 /f >nul
    reg add "HKLM\%%~K" /v PrintHeaderFooter /t REG_DWORD /d 0 /f >nul 2>&1
  ) else (
    reg delete "HKCU\%%~K" /v PrintHeaderFooter /f >nul 2>&1
    reg delete "HKLM\%%~K" /v PrintHeaderFooter /f >nul 2>&1
  )
)

if "%ACTION%"=="add" (
  echo Done: receipts print without the date, title and web address.
) else (
  echo Undone: the print window's "Headers and footers" option is back to normal.
)
echo Close every Chrome / Edge window and open it again.
pause
