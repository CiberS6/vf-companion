@echo off
rem Links an Android phone to the plugin over USB. Leave this window open while you play.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phone-usb.ps1" %*
pause
