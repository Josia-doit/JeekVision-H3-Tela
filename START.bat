@echo off
rem ===================================================================
rem  JeekVision-H3-Tela 吉客视界 - 本地 AI 视频创作工作台
rem  作者：吉客AI (JeekAI)
rem  B站：https://space.bilibili.com/3706973113551694
rem  本脚本以 GBK(ANSI) + CRLF 保存，请勿改成 UTF-8
rem ===================================================================
setlocal enabledelayedexpansion
chcp 936 >nul
cd /d "%~dp0"
title JeekVision-H3-Tela
color 07
cls
echo =====================================================================
echo ★★  吉客视界 · JeekVision-H3-Tela v0.2.0  ★★
echo ---------------------------------------------------------------------
echo Build on the open-source project sfumato-ai/tela
echo ---------------------------------------------------------------------
echo → 前往吉客AI B站首页观看更多AI教程
echo https://space.bilibili.com/3706973113551694
echo =====================================================================
echo ^>^> 检查是否已有实例在运行 ...
if exist "%~dp0python_embeded\python.exe" (
    "%~dp0python_embeded\python.exe" "%~dp0run_jeekvision.py" --check-single
    if errorlevel 1 exit /b 1
)
echo ^>^> 正在清理残留进程，释放 17890 端口 ...
echo ^>^> Cleaning up leftover processes to free port 17890 ...
if exist "%~dp0jeektoolkit\kill_processes.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0jeektoolkit\kill_processes.ps1" -RootDir "%~dp0"
) else if exist "%~dp0jeekvision\jeektoolkit\kill_processes.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0jeekvision\jeektoolkit\kill_processes.ps1" -RootDir "%~dp0"
) else (
    echo ^>^> 未找到残留清理脚本，跳过（启动引导将兜底释放端口）
    echo ^>^> Cleanup script not found; bootstrap will free the port.
)
echo =====================================================================
echo ^>^> 正在启动吉客视界，请稍候 ...
echo ^>^> Starting JeekVision, please wait ...
echo =====================================================================
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0jeekvision\bootstrap.ps1"
if errorlevel 1 (
    color 0C
    echo.
    echo   [启动失败] 请查看上方日志，或到 B 站评论区反馈
    echo   https://space.bilibili.com/3706973113551694
    echo.
    pause
)
endlocal
