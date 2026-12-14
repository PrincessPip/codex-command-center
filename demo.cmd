@echo off
setlocal
node --disable-warning=ExperimentalWarning "%~dp0center.mjs" demo --open
if errorlevel 1 pause
