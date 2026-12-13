@echo off
rem ===================================================================
rem  JeekVision 吉客视界 - 清理残留进程
rem  结束未退干净的服务、操作台窗口、渲染引擎与启动引导进程
rem  本脚本以 GBK(ANSI) + CRLF 保存，请勿改成 UTF-8
rem ===================================================================
setlocal
chcp 936 >nul
cd /d "%~dp0.."
title Kill leftover processes - JeekVision

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0kill_processes.ps1"
echo.
timeout /t 2 >nul
endlocal
