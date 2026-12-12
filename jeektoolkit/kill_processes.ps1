# JeekVision 残留进程清理：只处理本项目启动器、操作台窗口、渲染引擎及启动引导进程。
param([switch]$DryRun)
$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot

# 排除脚本自身及其父进程链，避免误杀当前命令行。
$selfChain = @([int]$PID)
$cur = Get-CimInstance Win32_Process -Filter "ProcessId = $PID"
while ($cur -and [int]$cur.ParentProcessId -gt 0) {
    $ppid = [int]$cur.ParentProcessId
    if ($selfChain -contains $ppid) { break }
    $selfChain += $ppid
    $cur = Get-CimInstance Win32_Process -Filter "ProcessId = $ppid"
}

$all = @(Get-CimInstance Win32_Process)
$pythonTargets = @($all | Where-Object {
    $selfChain -notcontains [int]$_.ProcessId -and
    $_.Name -in @('python.exe', 'pythonw.exe') -and
    ([string]$_.CommandLine) -match 'run_jeekvision\.py|jeekvision\.app'
})
$browserTargets = @($all | Where-Object {
    $selfChain -notcontains [int]$_.ProcessId -and
    $_.Name -in @('msedge.exe', 'chrome.exe') -and
    ([string]$_.CommandLine) -like '*app-window-profile*'
})
$engineTargets = @($all | Where-Object {
    $selfChain -notcontains [int]$_.ProcessId -and
    $_.Name -eq 'tela.exe' -and
    (([string]$_.CommandLine) -like "*$root*" -or
     $pythonTargets.ProcessId -contains [int]$_.ParentProcessId -or
     [string]::IsNullOrWhiteSpace([string]$_.CommandLine))
})
$bootTargets = @($all | Where-Object {
    $selfChain -notcontains [int]$_.ProcessId -and
    $_.Name -in @('powershell.exe', 'pwsh.exe') -and
    ([string]$_.CommandLine) -like '*bootstrap.ps1*' -and
    ([string]$_.CommandLine) -like "*$root*"
})

$targets = @($engineTargets) + @($browserTargets) + @($pythonTargets) + @($bootTargets)
$seen = @{}
$ordered = @()
foreach ($p in $targets) {
    $id = [int]$p.ProcessId
    if (-not $seen.ContainsKey($id)) { $seen[$id] = $true; $ordered += $p }
}

if ($DryRun) {
    foreach ($p in $ordered) { Write-Host ("  待清理 {0} (PID {1})" -f $p.Name, $p.ProcessId) }
    Write-Host ("预检完成：{0} 个目标进程（未结束任何进程）" -f $ordered.Count)
    return
}

$killed = 0
foreach ($p in $ordered) {
    try {
        Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction Stop
        Write-Host ("  已结束 {0} (PID {1})" -f $p.Name, $p.ProcessId)
        $killed++
    } catch { }
}
Write-Host ("进程清理完成：{0} 个" -f $killed)
