@echo off
cd /d "%~dp0"
if exist "Instinct Console\Windows-1.10.1\Instinct Console.exe" (
    start "" "Instinct Console\Windows-1.10.1\Instinct Console.exe"
) else (
    echo Compile o aplicativo com: python "Instinct Console\build\windows.py"
    pause
)
