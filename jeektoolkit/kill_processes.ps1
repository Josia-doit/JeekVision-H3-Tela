# JeekVision 残留进程清理：只处理本项目启动器、操作台窗口、渲染引擎及启动引导进程。
param([switch]$DryRun, [string]$RootDir = '')
$ErrorActionPreference = 'SilentlyContinue'
$root = if ($RootDir) { $RootDir.TrimEnd('\') } else { Split-Path -Parent $PSScriptRoot }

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
    ([string]$_.CommandLine) -match 'run_jeekvision\.py|jeekvision\.app|webview2[\\/]host\.py'
})
$browserTargets = @($all | Where-Object {
    $selfChain -notcontains [int]$_.ProcessId -and
    $_.Name -in @('msedge.exe', 'chrome.exe', 'msedgewebview2.exe') -and
    ([string]$_.CommandLine) -match 'app-window-profile|jv-wv2-host'
})
$launcherTargets = @($all | Where-Object {
    $selfChain -notcontains [int]$_.ProcessId -and
    $_.Name -in @('JeekVision.exe', 'JeekVisionWindow.exe') -and
    (([string]$_.ExecutablePath) -like "*$root*" -or [string]::IsNullOrWhiteSpace([string]$_.ExecutablePath))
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

# 按监听端口兜底：确保默认 17890（以及 data\runtime_port.txt 记录的实时端口）腾空。
# 端口占用者可能不是上面按特征识别的进程（例如旧版遗留实例），这里直接按 Listen 状态取 OwningProcess。
# 排除系统进程（PID<=4）与当前清理链的祖先进程，避免误杀自身。
$ports = @(17890)
$portFile = Join-Path $root 'data\runtime_port.txt'
if (Test-Path -LiteralPath $portFile -PathType Leaf) {
    $recorded = ([System.IO.File]::ReadAllText($portFile) -replace '\s', '')
    if ($recorded -match '^\d+$' -and [int]$recorded -gt 0) { $ports += [int]$recorded }
}
$portTargets = @()
foreach ($port in @($ports | Select-Object -Unique)) {
    foreach ($c in @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
        $owner = [int]$c.OwningProcess
        if ($owner -le 4 -or $selfChain -contains $owner) { continue }
        $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $owner" -ErrorAction SilentlyContinue
        if ($procInfo) { $portTargets += $procInfo }
    }
}

# 递归收集目标进程的后代（如 WebView2 的渲染/GPU 子进程），避免只杀宿主留下孤儿子进程
$queue = New-Object System.Collections.Generic.Queue[int]
$visited = @{}
foreach ($p in @($engineTargets) + @($browserTargets) + @($pythonTargets) + @($bootTargets) + @($launcherTargets) + @($portTargets)) {
    $id = [int]$p.ProcessId
    if (-not $visited.ContainsKey($id)) { $visited[$id] = $true; $queue.Enqueue($id) }
}
$descendants = @()
while ($queue.Count -gt 0) {
    $curId = $queue.Dequeue()
    foreach ($p in $all) {
        $cid = [int]$p.ProcessId
        if (-not $visited.ContainsKey($cid) -and [int]$p.ParentProcessId -eq $curId -and $selfChain -notcontains $cid) {
            $visited[$cid] = $true
            $descendants += $p
            $queue.Enqueue($cid)
        }
    }
}
$targets = @($engineTargets) + @($browserTargets) + @($pythonTargets) + @($bootTargets) + @($launcherTargets) + @($portTargets) + @($descendants)
$seen = @{}
$ordered = @()
foreach ($p in $targets) {
    $id = [int]$p.ProcessId
    if (-not $seen.ContainsKey($id)) { $seen[$id] = $true; $ordered += $p }
}

if ($DryRun) {
    foreach ($p in $ordered) { Write-Host ("  To clean {0} (PID {1})" -f $p.Name, $p.ProcessId) }
    Write-Host ("Dry run complete: {0} target process(es), nothing was terminated." -f $ordered.Count)
    return
}

$killed = 0
foreach ($p in $ordered) {
    try {
        Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction Stop
        Write-Host ("  Terminated {0} (PID {1})" -f $p.Name, $p.ProcessId)
        $killed++
    } catch { }
}
Write-Host ("Process cleanup complete: {0} terminated." -f $killed)
