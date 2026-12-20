@echo off
setlocal
cd /d "%~dp0"
set PORT=4173
node launch.mjs
if errorlevel 1 pause
