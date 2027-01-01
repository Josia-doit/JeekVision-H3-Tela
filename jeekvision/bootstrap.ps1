# JeekVision-H3-Tela v0.2.0 启动引导 (UTF-8 with BOM)
$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location -Path $RootDir
# 老用户自更新不会安装 jeektoolkit 辅助目录；若残留清理脚本缺失，这里兜底释放端口。
$cleanupFallback = Join-Path $RootDir "jeektoolkit\kill_processes.ps1"
$cleanupFallbackNested = Join-Path $RootDir "jeekvision\jeektoolkit\kill_processes.ps1"
if (-not (Test-Path -LiteralPath $cleanupFallback -PathType Leaf) -and
    -not (Test-Path -LiteralPath $cleanupFallbackNested -PathType Leaf)) {
    $selfChainPids = @([int]$PID)
    $chainCur = Get-CimInstance Win32_Process -Filter "ProcessId = $PID" -ErrorAction SilentlyContinue
    while ($chainCur -and [int]$chainCur.ParentProcessId -gt 0) {
        $parentId = [int]$chainCur.ParentProcessId
        if ($selfChainPids -contains $parentId) { break }
        $selfChainPids += $parentId
        $chainCur = Get-CimInstance Win32_Process -Filter "ProcessId = $parentId" -ErrorAction SilentlyContinue
    }
    $fallbackPorts = @(17890)
    $fallbackPortFile = Join-Path $RootDir "data\runtime_port.txt"
    if (Test-Path -LiteralPath $fallbackPortFile -PathType Leaf) {
        try {
            $recordedPort = ([System.IO.File]::ReadAllText($fallbackPortFile) -replace '\s', '')
            if ($recordedPort -match '^\d+$' -and [int]$recordedPort -gt 0) { $fallbackPorts += [int]$recordedPort }
        } catch {}
    }
    foreach ($port in @($fallbackPorts | Select-Object -Unique)) {
        foreach ($conn in @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
            $owner = [int]$conn.OwningProcess
            if ($owner -le 4 -or $selfChainPids -contains $owner) { continue }
            try { Stop-Process -Id $owner -Force -ErrorAction Stop } catch {}
        }
    }
}
# Startup output is bilingual because browser language storage is not available here.
$MsgZh = Get-Content -LiteralPath (Join-Path $PSScriptRoot "web\locales\zh-CN.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$MsgEn = Get-Content -LiteralPath (Join-Path $PSScriptRoot "web\locales\en.json") -Raw -Encoding UTF8 | ConvertFrom-Json
function Get-AppMessage([string]$Key, [object[]]$Values = @()) {
    return (([string]$MsgZh.$Key -f $Values) + " / " + ([string]$MsgEn.$Key -f $Values))
}

# PyPI 镜像兜底列表：任一源连不上自动切下一个，最后回官方 PyPI。
# 顺序按国内可达率排；华为云放前面（绿色版 Python 也从华为云拉取，同一网络通常可达）。
$script:PipMirrors = @(
    "https://pypi.tuna.tsinghua.edu.cn/simple",
    "https://mirrors.aliyun.com/pypi/simple/",
    "https://repo.huaweicloud.com/repository/pypi/simple/",
    "https://pypi.mirrors.ustc.edu.cn/simple/",
    "https://pypi.doubanio.com/simple/",
    ""
)
# 依次尝试各镜像安装依赖；$ExtraArgs 为 pip install 后的固定参数数组。
# 返回 $true 表示某个源成功；单源用 --retries 1 --timeout 12 快速失败，避免卡死。
function Install-PipWithFallback([string[]]$Packages, [string[]]$ExtraArgs = @()) {
    foreach ($mirror in $script:PipMirrors) {
        $label = if ($mirror) { $mirror } else { "PyPI 官方源 / official PyPI" }
        Write-Host (Get-AppMessage "bootstrap.pypi_try" @($label)) -ForegroundColor DarkYellow
        $idxArgs = @("-i", $mirror) + $ExtraArgs
        if (-not $mirror) { $idxArgs = $ExtraArgs }
        & $script:PyExe -m pip install @Packages @idxArgs --retries 1 --timeout 12 --no-warn-script-location
        if ($LASTEXITCODE -eq 0) { return $true }
    }
    return $false
}

$Host.UI.RawUI.WindowTitle = "JeekVision-H3-Tela"

Write-Host "" 
Write-Host "" 

function Test-WorkingPython([string]$ExePath) {
    if ([string]::IsNullOrWhiteSpace($ExePath)) { return $false }
    if (-not (Test-Path -LiteralPath $ExePath -PathType Leaf)) { return $false }
    try {
        $out = & $ExePath -c "import sys; print('PY_OK' if sys.version_info >= (3, 9) else 'OLD')" 2>$null
        return ($LASTEXITCODE -eq 0 -and ($out -join "") -match "PY_OK")
    } catch {
        return $false
    }
}

function Find-SystemPython {
    # 0. 随包自带绿色版 python_embeded 永远优先（整合包自带；源码部署首次启动自动下载的也放这里）
    $localEmbed = Join-Path $RootDir "python_embeded\python.exe"
    if (Test-WorkingPython $localEmbed) { return $localEmbed }

    # 1. 源码部署：首次启动向导选中并写进配置的系统 Python（仍需校验确实可用）
    $cfgFile = Join-Path $RootDir "jeekvision_config.json"
    if (Test-Path -LiteralPath $cfgFile -PathType Leaf) {
        try {
            $cfg = Get-Content -LiteralPath $cfgFile -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($cfg.python_path -and (Test-WorkingPython $cfg.python_path)) { return $cfg.python_path }
        } catch {}
    }

    # 2. 检查 Windows 官方 Python 启动器 py.exe (即使安装时未勾选 Add to PATH 也能精准找到!)
    $pyLauncher = Get-Command "py.exe" -ErrorAction SilentlyContinue
    if ($pyLauncher) {
        try {
            $pyResolved = (& $pyLauncher.Source -3 -c "import sys; print(sys.executable)" 2>$null | Select-Object -First 1)
            if ($pyResolved) { $pyResolved = $pyResolved.Trim() }
            if (Test-WorkingPython $pyResolved) { return $pyResolved }
        } catch {}
    }

    # 3. 检查当前 PATH 中的 python / python3 (实测运行，兼容微软商店安装的真实 Python，同时自动跳过 0KB 假别名!)
    foreach ($cmdName in @("python.exe", "python3.exe")) {
        $cmds = Get-Command $cmdName -All -ErrorAction SilentlyContinue
        foreach ($c in $cmds) {
            if (Test-WorkingPython $c.Source) { return $c.Source }
        }
    }

    # 4. 扫描 Windows 注册表 PythonCore (覆盖 HKCU 与 HKLM)
    $regRoots = @(
        "HKCU:\Software\Python\PythonCore",
        "HKLM:\Software\Python\PythonCore",
        "HKLM:\Software\WOW6432Node\Python\PythonCore"
    )
    foreach ($rr in $regRoots) {
        if (Test-Path $rr) {
            $vers = Get-ChildItem -Path $rr -ErrorAction SilentlyContinue | Sort-Object Name -Descending
            foreach ($v in $vers) {
                $ip = Join-Path $v.PSPath "InstallPath"
                if (Test-Path $ip) {
                    $prop = Get-ItemProperty -Path $ip -ErrorAction SilentlyContinue
                    if ($prop.ExecutablePath -and (Test-WorkingPython $prop.ExecutablePath)) {
                        return $prop.ExecutablePath
                    }
                    if ($prop.'(default)') {
                        $cand = Join-Path $prop.'(default)' "python.exe"
                        if (Test-WorkingPython $cand) { return $cand }
                    }
                }
            }
        }
    }

    # 5. 扫描 C:\Users\* 所有账户目录 (彻底解决右键“以管理员身份运行”导致环境变量切换到 Administrator 找不到原账户 Python 的问题!)
    $cands = New-Object System.Collections.Generic.List[string]
    if (Test-Path "C:\Users") {
        foreach ($uDir in (Get-ChildItem "C:\Users" -Directory -ErrorAction SilentlyContinue)) {
            $u = $uDir.FullName
            foreach ($p in (Get-ChildItem "$u\AppData\Local\Programs\Python\Python3*\python.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending)) {
                $cands.Add($p.FullName)
            }
            $cands.Add("$u\anaconda3\python.exe")
            $cands.Add("$u\miniconda3\python.exe")
            $cands.Add("$u\scoop\apps\python\current\python.exe")
        }
    }

    # 6. 扫描全盘常见安装位置与 ComfyUI 便携包目录
    foreach ($p in (Get-ChildItem "C:\Program Files\Python3*\python.exe", "C:\Python3*\python.exe", "C:\ProgramData\anaconda3\python.exe", "C:\ProgramData\miniconda3\python.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending)) {
        $cands.Add($p.FullName)
    }
    $parentDir = Split-Path -Parent $RootDir
    if ($parentDir) {
        $cands.Add((Join-Path $parentDir "ComfyUI_windows_portable\python_embeded\python.exe"))
    }
    foreach ($drv in @("C", "D", "E", "F")) {
        if (Test-Path "${drv}:\AIGC\ComfyUI_windows_portable\python_embeded\python.exe") {
            $cands.Add("${drv}:\AIGC\ComfyUI_windows_portable\python_embeded\python.exe")
        }
    }

    foreach ($cand in $cands) {
        if (Test-WorkingPython $cand) { return $cand }
    }
    return ""
}

function Install-PortablePython {
    Write-Host ""
    Write-Host (Get-AppMessage "bootstrap.python_missing") -ForegroundColor Yellow
    $PyDir = Join-Path $RootDir "python_embeded"
    New-Item -ItemType Directory -Force -Path $PyDir | Out-Null
    $PyZip = Join-Path $env:TEMP "tela_python312_embed.zip"

    # 国内镜像优先（国内快），随后官方原版兜底（国外网络也能直连）；
    # 单源 25s 超时快速失败，避免国外用户被国内镜像各卡一分钟。
    $urls = @(
        "https://mirrors.huaweicloud.com/python/3.12.8/python-3.12.8-embed-amd64.zip",
        "https://www.python.org/ftp/python/3.12.8/python-3.12.8-embed-amd64.zip",
        "https://mirrors.aliyun.com/python-release/python-3.12.8-embed-amd64.zip"
    )
    $dlOk = $false
    foreach ($u in $urls) {
        try {
            Write-Host (Get-AppMessage "bootstrap.download_source" @($u))
            Invoke-WebRequest -UseBasicParsing -Uri $u -OutFile $PyZip -TimeoutSec 25
            if ((Test-Path $PyZip) -and ((Get-Item $PyZip).Length -gt 5000000)) {
                $dlOk = $true
                break
            }
        } catch {
            Write-Host (Get-AppMessage "bootstrap.fallback") -ForegroundColor DarkYellow
        }
    }
    if (-not $dlOk) {
        Write-Host (Get-AppMessage "bootstrap.python_failed") -ForegroundColor Red
        Write-Host (Get-AppMessage "bootstrap.python_manual") -ForegroundColor Yellow
        exit 1
    }

    Expand-Archive -Path $PyZip -DestinationPath $PyDir -Force
    $PthFile = Join-Path $PyDir "python312._pth"
    "python312.zip`r`n.`r`n..`r`nLib\site-packages`r`nimport site`r`n" | Set-Content -Path $PthFile -Encoding ASCII

    $PyExe = Join-Path $PyDir "python.exe"
    $script:PyExe = $PyExe
    $GetPip = Join-Path $env:TEMP "tela_get_pip.py"
    Write-Host (Get-AppMessage "bootstrap.pip_setup") -ForegroundColor Yellow
    # get-pip.py 本身也多源下载，bootstrap.pypa.io 国内常不通。
    $getPipUrls = @(
        "https://bootstrap.pypa.io/get-pip.py",
        "https://mirrors.aliyun.com/pypi/get-pip.py",
        "https://mirrors.huaweicloud.com/repository/pypi/get-pip.py"
    )
    $getPipOk = $false
    foreach ($u in $getPipUrls) {
        try {
            Invoke-WebRequest -UseBasicParsing -Uri $u -OutFile $GetPip -TimeoutSec 45
            if ((Test-Path $GetPip) -and ((Get-Item $GetPip).Length -gt 10000)) { $getPipOk = $true; break }
        } catch { Write-Host (Get-AppMessage "bootstrap.fallback") -ForegroundColor DarkYellow }
    }
    if ($getPipOk) {
        # get-pip 也走多源轮询，任一镜像装上 pip 即可。
        foreach ($mirror in $script:PipMirrors) {
            $label = if ($mirror) { $mirror } else { "PyPI 官方源 / official PyPI" }
            Write-Host (Get-AppMessage "bootstrap.pypi_try" @($label)) -ForegroundColor DarkYellow
            $idxArgs = if ($mirror) { @("-i", $mirror) } else { @() }
            & $PyExe $GetPip @idxArgs --no-warn-script-location --retries 1 --timeout 12
            if ($LASTEXITCODE -eq 0) { break }
        }
    }
    return $PyExe
}

$PyExe = Find-SystemPython
if ([string]::IsNullOrWhiteSpace($PyExe)) {
    $PyExe = Install-PortablePython
}
$script:PyExe = $PyExe

# 检查 pip 是否存在（兼容极少数未装 pip 的精简 Python）
& $PyExe -c "import fastapi, uvicorn, multipart, requests" 2>$null
if ($LASTEXITCODE -ne 0) {
    & $PyExe -m pip --version >$null 2>$null
    if ($LASTEXITCODE -ne 0) {
        Write-Host (Get-AppMessage "bootstrap.pip_missing") -ForegroundColor Yellow
        & $PyExe -m ensurepip --upgrade 2>$null
        if ($LASTEXITCODE -ne 0) {
            $GetPip = Join-Path $env:TEMP "tela_get_pip.py"
            $getPipUrls = @(
                "https://bootstrap.pypa.io/get-pip.py",
                "https://mirrors.aliyun.com/pypi/get-pip.py",
                "https://mirrors.huaweicloud.com/repository/pypi/get-pip.py"
            )
            $getPipOk = $false
            foreach ($u in $getPipUrls) {
                try {
                    Invoke-WebRequest -UseBasicParsing -Uri $u -OutFile $GetPip -TimeoutSec 45
                    if ((Test-Path $GetPip) -and ((Get-Item $GetPip).Length -gt 10000)) { $getPipOk = $true; break }
                } catch { Write-Host (Get-AppMessage "bootstrap.fallback") -ForegroundColor DarkYellow }
            }
            if ($getPipOk) {
                foreach ($mirror in $script:PipMirrors) {
                    $label = if ($mirror) { $mirror } else { "PyPI 官方源 / official PyPI" }
                    Write-Host (Get-AppMessage "bootstrap.pypi_try" @($label)) -ForegroundColor DarkYellow
                    $idxArgs = if ($mirror) { @("-i", $mirror) } else { @() }
                    & $PyExe $GetPip @idxArgs --no-warn-script-location --retries 1 --timeout 12
                    if ($LASTEXITCODE -eq 0) { break }
                }
            }
        }
    }

    Write-Host (Get-AppMessage "bootstrap.dependencies") -ForegroundColor Cyan
    # 锁定到包内验证过的稳定组合：最新版 fastapi 会引入 opentelemetry 依赖，
    # 网络不稳时装不全会导致 opentelemetry.logs 缺失而启动崩溃（无系统 Python 的用户只靠包内环境）。
    $deps = @("fastapi==0.165.1", "uvicorn==0.55.0", "python-multipart==0.0.34", "requests==2.34.2", "opentelemetry-api==1.46.1")
    if (-not (Install-PipWithFallback $deps)) {
        Write-Host (Get-AppMessage "bootstrap.dependencies_failed") -ForegroundColor Red
        exit 1
    }
}

$env:PYTHONPATH = $RootDir
$env:TELA_ROOT_DIR = $RootDir
$Launcher = Join-Path $RootDir "run_jeekvision.py"
if (Test-Path -LiteralPath $Launcher -PathType Leaf) {
    & $PyExe $Launcher
} else {
    & $PyExe -c "import os, runpy, sys; r = os.environ['TELA_ROOT_DIR']; sys.path.insert(0, r); os.chdir(r); runpy.run_module('jeekvision.app', run_name='__main__', alter_sys=True)"
}
if ($LASTEXITCODE -ne 0) {
    Write-Host (Get-AppMessage "bootstrap.failed") -ForegroundColor Red
    exit 1
}
