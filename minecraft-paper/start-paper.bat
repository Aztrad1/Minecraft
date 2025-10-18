@echo off
cd /d "%~dp0"

REM 
set "JAR="
for %%F in (paper-*.jar) do set "JAR=%%F"

if "%JAR%"=="" (
  echo No se encontro ningun archivo paper-*.jar en %CD%
  pause
  exit /b 1
)

echo Iniciando Paper con: %JAR%
java -Xms4G -Xmx8G -jar "%JAR%" nogui
pause