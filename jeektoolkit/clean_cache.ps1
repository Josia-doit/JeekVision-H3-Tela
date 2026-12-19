# JeekVision 缓存清理：浏览器缓存、运行临时文件、用户上传素材缓存、下载临时文件、tela 磁盘换页残留。
$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
$profile = Join-Path $root 'data\app-window-profile'

$dirs = @(
    (Join-Path $profile 'component_crx_cache'),
    (Join-Path $profile 'ProvenanceData'),
    (Join-Path $profile 'GPUPersistentCache'),
    (Join-Path $profile 'BrowserMetrics'),
    (Join-Path $profile 'Safe Browsing'),
    (Join-Path $profile 'Edge Shopping'),
    (Join-Path $profile 'Edge Wallet'),
    (Join-Path $profile 'EdgeLanguageDetectionModel'),
    (Join-Path $profile 'Edge Entity Extraction'),
    (Join-Path $profile 'Subresource Filter'),
    (Join-Path $profile 'Default\Cache'),
    (Join-Path $profile 'Default\Code Cache'),
    (Join-Path $profile 'Default\Service Worker\CacheStorage'),
    (Join-Path $profile 'Default\DawnGraphiteCache'),
    (Join-Path $profile 'Default\DawnWebGPUCache'),
    (Join-Path $profile 'Default\GPUCache'),
    (Join-Path $root 'data\_cdp_profile'),
    (Join-Path $root 'data\_cdp_profile2'),
    (Join-Path $root 'outputs\uploads'),
    (Join-Path $root 'outputs\cache'),
    (Join-Path $root 'models\_jeekvision_dl_tmp'),
    (Join-Path $root '__pycache__'),
    (Join-Path $root 'jeekvision\__pycache__')
)
$files = @(
    (Join-Path $root 'outputs\latest_debug.log'),
    (Join-Path $profile 'Default\Favicons'),
    (Join-Path $profile 'Default\Favicons-journal')
)

$bytes = 0
$count = 0
# 进度输出：每清理一项打印一行，明确列出清理了什么 / 释放多少；cmd 窗口实时可见。
function Show-Clean($kind, $path, $size) {
    $script:count++
    $kb = [math]::Round([double]$size / 1KB, 1)
    Write-Host ("  [{0}] {1} — {2} KB  {3}" -f $script:count, $kind, $kb, $path)
}
Write-Host "── 清理浏览器缓存与程序临时目录 ──"
foreach ($dir in $dirs) {
    if (Test-Path -LiteralPath $dir -PathType Container) {
        $sz = (Get-ChildItem -LiteralPath $dir -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
        $bytes += $sz
        Show-Clean "目录" $dir $sz
        Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
foreach ($file in $files) {
    if (Test-Path -LiteralPath $file -PathType Leaf) {
        $sz = (Get-Item -LiteralPath $file).Length
        $bytes += $sz
        Show-Clean "文件" $file $sz
        Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
    }
}
# 未下载完的残留：下载器把分片写在目标文件旁边（.part / .part.<序号>），
# 引擎包则是 tela-windows-x86_64*.part。强关后台或闪退时不会走正常清理，
# 这里按模型目录 + 引擎目录统一扫掉（模型 / 引擎等一切经本程序下载的未完成文件）。
$partialCount = 0
$modelDirs = @()
$cfgFile = Join-Path $root 'jeekvision_config.json'
if (Test-Path -LiteralPath $cfgFile -PathType Leaf) {
    try {
        $cfg = [System.IO.File]::ReadAllText($cfgFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
        foreach ($d in @($cfg.model_dirs)) {
            if (-not [string]::IsNullOrWhiteSpace([string]$d)) { $modelDirs += [string]$d }
        }
        if (-not [string]::IsNullOrWhiteSpace([string]$cfg.models_dir)) { $modelDirs += [string]$cfg.models_dir }
    } catch { }
}
# 模型目录 + 引擎目录及其父目录（引擎下载的 .part 分片写在 engines/ 同级）。
$modelDirs += (Join-Path $root 'models')
$enginesDir = Join-Path $root 'engines'
if (Test-Path -LiteralPath $enginesDir -PathType Container) {
    $modelDirs += $enginesDir
    $modelDirs += (Split-Path -Parent $enginesDir)
}
$seenDirs = @{}
Write-Host "── 清理未下载完的模型 / 引擎残留 ──"
foreach ($dir in $modelDirs) {
    try { $full = [System.IO.Path]::GetFullPath([string]$dir) } catch { continue }
    if ($seenDirs.ContainsKey($full) -or -not (Test-Path -LiteralPath $full -PathType Container)) { continue }
    $seenDirs[$full] = $true
    # 覆盖：模型分片 .part / .part.N；引擎包分片 tela-windows-x86_64*.part*。
    Get-ChildItem -LiteralPath $full -Recurse -Force -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '\.part(\.\d+)?$' -or $_.Name -match '^tela-windows-x86_64.*\.part' } |
        ForEach-Object {
            $bytes += $_.Length
            Show-Clean "下载残留" $_.FullName $_.Length
            Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue
            $partialCount++
        }
}
$dataDir = Join-Path $root 'data'
Write-Host "── 清理 data 目录临时项 ──"
if (Test-Path -LiteralPath $dataDir -PathType Container) {
    Get-ChildItem -LiteralPath $dataDir -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like '_*' } |
        ForEach-Object {
            if ($_.PSIsContainer) {
                $sz = (Get-ChildItem -LiteralPath $_.FullName -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
            } else {
                $sz = $_.Length
            }
            $bytes += $sz
            Show-Clean "data临时" $_.FullName $sz
            Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
        }
}
# tela 磁盘换页（--spill-dir）：内存不足时引擎把模型权重切片换出到磁盘，会话目录形如
# run_<pid>_<seq>_<ns>/，内含 shard_*.spill。正常退出引擎会自清；强杀/崩溃会残留。
# 引擎下次创建 SpillSession 时也会 sweep 掉「进程已死」的 run_* 目录，但只有真正用到
# 磁盘换页才触发；这里按同款判据补一层，避免强杀后残留长期占盘。
# 覆盖默认目录 ~/.cache/tela/spill 与设置面板里配置的自定义 spill_dir。
$spillDirs = @((Join-Path $env:USERPROFILE '.cache\tela\spill'))
if (Test-Path -LiteralPath $cfgFile -PathType Leaf) {
    try {
        $cfgSpill = [System.IO.File]::ReadAllText($cfgFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
        if (-not [string]::IsNullOrWhiteSpace([string]$cfgSpill.spill_dir)) {
            $spillDirs += [string]$cfgSpill.spill_dir
        }
    } catch { }
}
$spillCount = 0
$spillSeen = @{}
Write-Host "── 清理 tela 磁盘换页残留 ──"
foreach ($sd in $spillDirs) {
    try { $sdFull = [System.IO.Path]::GetFullPath([string]$sd) } catch { continue }
    if ($spillSeen.ContainsKey($sdFull) -or -not (Test-Path -LiteralPath $sdFull -PathType Container)) { continue }
    $spillSeen[$sdFull] = $true
    Get-ChildItem -LiteralPath $sdFull -Directory -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like 'run_*' } |
        ForEach-Object {
            # 只删「拥有者 PID 已不存在」的会话目录，避免误删正在运行的引擎会话。
            $ownerPid = 0
            if ($_.Name -match '^run_(\d+)_') { $ownerPid = [int]$matches[1] }
            $alive = $false
            if ($ownerPid -gt 0) {
                try { $alive = [bool](Get-Process -Id $ownerPid -ErrorAction SilentlyContinue) } catch { }
            }
            if (-not $alive) {
                $sz = (Get-ChildItem -LiteralPath $_.FullName -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
                $bytes += $sz
                Show-Clean "换页残留" $_.FullName $sz
                Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
                $spillCount++
            }
        }
}
# 运行日志：每次任务归档在 logs\runs\*.log，只清理 7 天前（LastWriteTime）的，保留最近一周排错用。
$logDir = Join-Path $root 'logs\runs'
$logCount = 0
$cutoff = (Get-Date).AddDays(-7)
Write-Host "── 清理一周前的运行日志（保留最近 7 天）──"
if (Test-Path -LiteralPath $logDir -PathType Container) {
    Get-ChildItem -LiteralPath $logDir -Filter '*.log' -File -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTime -lt $cutoff } |
        ForEach-Object {
            $bytes += $_.Length
            Show-Clean "旧日志($($_.LastWriteTime.ToString('yyyy-MM-dd')))" $_.FullName $_.Length
            Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue
            $logCount++
        }
} else {
    Write-Host "  （无 logs\runs 目录，跳过）"
}
if ($logCount -eq 0) { Write-Host "  没有一周前的日志，无需清理" }

$mb = [math]::Round([double]$bytes / 1MB, 1)
$extra = ''
if ($partialCount -gt 0) { $extra += "，其中未下载完的残留 $partialCount 个" }
if ($spillCount -gt 0) { $extra += "，tela 换页残留 $spillCount 个会话" }
if ($logCount -gt 0) { $extra += "，一周前日志 $logCount 份" }
Write-Host ("────────────────────────────────")
Write-Host ("清理完成：共 {0} 项，释放约 {1} MB{2}" -f $count, $mb, $extra)
