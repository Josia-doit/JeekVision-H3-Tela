@echo off
rem ===================================================================
rem  JeekVision 吉客视界 - 清理缓存垃圾
rem  先结束残留进程，再清理浏览器缓存、运行临时文件、上传素材缓存与一周前日志
rem  本脚本以 GBK(ANSI) + CRLF 保存，请勿改成 UTF-8
rem ===================================================================
setlocal
chcp 936 >nul
cd /d "%~dp0.."
title Clean cache - JeekVision

echo [1/2] 结束残留进程 ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0kill_processes.ps1"
echo.
echo [2/2] 清理缓存与一周前日志（下方逐项列出进度）...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0clean_cache.ps1"
echo.
echo 清理完成。
pause
endlocal
