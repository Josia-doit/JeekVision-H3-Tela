@echo off
rem ===================================================================
rem  JeekVision 吉客视界 - 重新打开操作台窗口
rem  在服务运行时使用；本脚本以 GBK(ANSI) + CRLF 保存，请勿改成 UTF-8
rem ===================================================================
setlocal enabledelayedexpansion
chcp 936 >nul
cd /d "%~dp0.."
title Reopen window - JeekVision

set "PORT=17890"
if exist "%~dp0..\data\runtime_port.txt" (
    set /p PORT=<"%~dp0..\data\runtime_port.txt"
)

set "URL=http://127.0.0.1:%PORT%/api/reopen-window"
curl.exe -s -m 5 "%URL%" >nul 2>&1
if %errorlevel% equ 0 (
    echo.
    echo   [OK] 操作台窗口已重新打开。
    timeout /t 2 >nul
) else (
    color 0C
    echo.
    echo   [提示] 服务未运行，无法重新打开窗口。
    echo   请先双击【START.bat】启动服务。
    echo.
    pause
)
endlocal
