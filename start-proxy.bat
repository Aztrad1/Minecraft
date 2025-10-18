@echo off
cd /d "%~dp0"

REM arrancar proxy node
echo Iniciando proxy Node.js...
node server\servermc.js

echo Proxy detenido.
pause