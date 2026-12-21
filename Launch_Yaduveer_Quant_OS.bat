@echo off
setlocal enabledelayedexpansion
title YADUVEER QUANT OS Launcher

cd /d "%~dp0"

echo ==================================================
echo   YADUVEER QUANT OS  ^|  Desktop Launcher
echo   Shell: PyWebView   ^|  Mode: PAPER DEFAULT
echo ==================================================
echo.

where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python not found on PATH. Install Python 3.11+ and retry.
    pause
    exit /b 1
)

echo [1/3] Checking Python desktop dependencies...
python -c "import webview, keyring, cryptography, duckdb, pyarrow, yaml, aiohttp" >nul 2>&1
if errorlevel 1 (
    echo [INFO] Installing missing desktop dependencies from backend\requirements-desktop.txt ...
    python -m pip install -r "backend\requirements-desktop.txt"
    if errorlevel 1 (
        echo [WARN] Some desktop packages failed to install. Launcher will fall back to browser mode if needed.
    )
) else (
    echo [OK] All desktop dependencies already installed.
)

echo [2/3] Checking frontend node_modules...
if not exist "frontend\node_modules" (
    echo [INFO] Installing frontend packages...
    pushd frontend
    call npm install
    popd
) else (
    echo [OK] frontend\node_modules present.
)

echo [3/3] Launching YADUVEER QUANT OS...
python "desktop\launch_os.py"

if errorlevel 1 (
    echo [ERROR] Launcher exited with an error.
    pause
)
endlocal
