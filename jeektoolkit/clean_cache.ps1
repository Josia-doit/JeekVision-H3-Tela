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
foreach ($dir in $dirs) {
    if (Test-Path -LiteralPath $dir -PathType Container) {
        $bytes += (Get-ChildItem -LiteralPath $dir -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
        $count++
        Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
foreach ($file in $files) {
    if (Test-Path -LiteralPath $file -PathType Leaf) {
        $bytes += (Get-Item -LiteralPath $file).Length
        $count++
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
foreach ($dir in $modelDirs) {
    try { $full = [System.IO.Path]::GetFullPath([string]$dir) } catch { continue }
    if ($seenDirs.ContainsKey($full) -or -not (Test-Path -LiteralPath $full -PathType Container)) { continue }
    $seenDirs[$full] = $true
    # 覆盖：模型分片 .part / .part.N；引擎包分片 tela-windows-x86_64*.part*。
    Get-ChildItem -LiteralPath $full -Recurse -Force -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '\.part(\.\d+)?$' -or $_.Name -match '^tela-windows-x86_64.*\.part' } |
        ForEach-Object {
            $bytes += $_.Length
            Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue
            $partialCount++
            $count++
        }
}
$dataDir = Join-Path $root 'data'
if (Test-Path -LiteralPath $dataDir -PathType Container) {
    Get-ChildItem -LiteralPath $dataDir -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like '_*' } |
        ForEach-Object {
            if ($_.PSIsContainer) {
                $bytes += (Get-ChildItem -LiteralPath $_.FullName -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
            } else {
                $bytes += $_.Length
            }
            Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
            $count++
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
                $bytes += (Get-ChildItem -LiteralPath $_.FullName -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
                Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
                $spillCount++
                $count++
            }
        }
}
$mb = [math]::Round([double]$bytes / 1MB, 1)
$extra = ''
if ($partialCount -gt 0) { $extra += "，其中未下载完的残留文件 $partialCount 个" }
if ($spillCount -gt 0) { $extra += "，其中 tela 磁盘换页残留 $spillCount 个会话" }
Write-Host ("缓存清理完成：{0} 项，约 {1} MB{2}" -f $count, $mb, $extra)
