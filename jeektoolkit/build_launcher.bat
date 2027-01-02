@echo off
rem 编译 JeekVision.exe 轻量启动器（GBK + CRLF + 无 BOM）
chcp 936 >nul
cd /d "%~dp0.."
setlocal enabledelayedexpansion
tasklist /FI "IMAGENAME eq JeekVision.exe" | find /I "JeekVision.exe" >nul 2>&1
if not errorlevel 1 (
    echo [INFO] 旧版启动器仍在运行，正在请求优雅关闭...
    "python_embeded\python.exe" "jeektoolkit\close_running.py"
    ping -n 8 127.0.0.1 >nul
)
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
    echo [ERROR] 未找到 .NET Framework 编译器 csc.exe
    pause
    exit /b 1
)
"%CSC%" /nologo /target:winexe /optimize+ /platform:x64 /win32icon:launcher\logo.ico /out:"JeekVision.exe" /r:System.Windows.Forms.dll /r:System.Drawing.dll "launcher\JeekVision.cs"
if errorlevel 1 (
    echo [ERROR] 启动器编译失败
    pause
    exit /b 1
)
echo [OK] 已生成 JeekVision.exe
