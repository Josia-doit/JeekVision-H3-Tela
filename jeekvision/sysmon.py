# -*- coding: utf-8 -*-
"""Lightweight Windows system telemetry for the JeekVision header monitor.

No third-party dependency: CPU/memory via ctypes on Windows APIs, disk via
shutil, GPU via nvidia-smi. Every read is best-effort and never raises.
"""

from __future__ import annotations

import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import threading
import time
from typing import Any

try:
    import winreg  # Windows only; used to read the CPU model without spawning processes.
except ImportError:
    winreg = None  # type: ignore[assignment]


class _MEMORYSTATUSEX(ctypes.Structure):
    _fields_ = [
        ("dwLength", wintypes.DWORD),
        ("dwMemoryLoad", wintypes.DWORD),
        ("ullTotalPhys", ctypes.c_ulonglong),
        ("ullAvailPhys", ctypes.c_ulonglong),
        ("ullTotalPageFile", ctypes.c_ulonglong),
        ("ullAvailPageFile", ctypes.c_ulonglong),
        ("ullTotalVirtual", ctypes.c_ulonglong),
        ("ullAvailVirtual", ctypes.c_ulonglong),
        ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
    ]


_LAST_CPU: tuple[float, float] | None = None
_CACHE: dict[str, Any] = {"ts": 0.0, "data": {}}
_CACHE_TTL = 0.9

# Disk IO counters cost ~1s per read, so they are refreshed on a background
# thread and merged into the next snapshot without blocking the API.
_DISK_IO: dict[str, Any] = {}
_DISK_IO_LOCK = threading.Lock()
_DISK_IO_BUSY = False
_DISK_IO_TTL = 1.6

# CPU frequency/temperature/power come from WMI and are expensive to query,
# so they are refreshed on a background thread and merged into snapshots.
_CPU_EXTRA: dict[str, Any] = {"freq_mhz": 0.0, "temp_c": 0, "power_w": 0.0}
_CPU_EXTRA_LOCK = threading.Lock()
_CPU_EXTRA_BUSY = False
_CPU_EXTRA_TTL = 3.0

# Paging File(_Total)\% Usage is read directly via PDH (no subprocess, instant).
_PDH_PF: dict[str, Any] = {"query": None, "counter": None, "ts": 0.0, "pct": 0.0, "ok": False}
_PDH_PF_TTL = 1.0


class _PDH_FMT_COUNTERVALUE(ctypes.Structure):
    _fields_ = [
        ("CStatus", wintypes.DWORD),
        ("_pad", wintypes.DWORD),
        ("DoubleValue", ctypes.c_double),
    ]


def _pagefile_pct() -> float:
    """Windows pagefile utilization percentage via PDH; 0 if unavailable."""
    if os.name != "nt":
        return 0.0
    now = time.monotonic()
    if _PDH_PF["ok"] and now - float(_PDH_PF["ts"]) < _PDH_PF_TTL:
        return float(_PDH_PF["pct"])
    try:
        pdh = ctypes.windll.pdh
        if _PDH_PF["query"] is None:
            q = ctypes.c_void_p()
            c = ctypes.c_void_p()
            if pdh.PdhOpenQueryW(None, None, ctypes.byref(q)) != 0:
                return float(_PDH_PF["pct"])
            if pdh.PdhAddEnglishCounterW(
                q, r"\Paging File(_Total)\% Usage", None, ctypes.byref(c)
            ) != 0:
                pdh.PdhCloseQuery(q)
                return float(_PDH_PF["pct"])
            _PDH_PF["query"], _PDH_PF["counter"] = q, c
        if pdh.PdhCollectQueryData(_PDH_PF["query"]) != 0:
            return float(_PDH_PF["pct"])
        val = _PDH_FMT_COUNTERVALUE()
        if pdh.PdhGetFormattedCounterValue(
            _PDH_PF["counter"], 0x00000200, None, ctypes.byref(val)
        ) == 0 and val.CStatus == 0:
            _PDH_PF["pct"] = round(max(0.0, min(100.0, float(val.DoubleValue))), 1)
            _PDH_PF["ok"] = True
            _PDH_PF["ts"] = now
    except Exception:
        pass
    return float(_PDH_PF["pct"])

# Physical disks are sampled via IOCTL_DISK_PERFORMANCE on a background thread.
# The layout below matches Windows' 88-byte DISK_PERFORMANCE record.
_PHYS_IO: dict[int, dict[str, float]] = {}
_PHYS_IO_LOCK = threading.Lock()
_PHYS_IO_BUSY = False
_PHYS_IO_TTL = 1.2
_DISK_MAP: dict[int, dict[str, str]] = {}
_DISK_MAP_TS = 0.0
_DISK_MAP_TTL = 3600.0

_IOCTL_DISK_PERFORMANCE = 0x00070020


class _DISK_PERFORMANCE(ctypes.Structure):
    # Field order observed on Windows 10/11: counters first, then a 16-byte
    # gap (counts), FILETIME query stamp, storage manager name and device id.
    _fields_ = [
        ("BytesRead", ctypes.c_int64),
        ("BytesWritten", ctypes.c_int64),
        ("ReadTime", ctypes.c_int64),
        ("WriteTime", ctypes.c_int64),
        ("IdleTime", ctypes.c_int64),
        ("_counts0", ctypes.c_int64),
        ("_counts1", ctypes.c_int64),
        ("QueryTime", ctypes.c_int64),
        ("StorageManagerName", ctypes.c_wchar * 8),
        ("StorageDeviceNumber", ctypes.c_int64),
    ]


# CUDA utilization from the WDDM CUDA compute node (engtype_Cuda), the same
# source Task Manager and Argus label "CUDA". Only the CUDA engine counts: the
# 3D engine (desktop/compositor rendering) and nvidia-smi's utilization.gpu
# both stay non-zero with no AI job running, so neither may stand in for CUDA.
# Node running times come from D3DKMT; no fallback to a graphics counter.
_CUDA_ENG: dict[str, Any] = {"value": 0.0, "ok": False}
_CUDA_ENG_LOCK = threading.Lock()
_CUDA_THREAD_STARTED = False
_D3DKMT_QUERY_SIZE = 0x328          # sizeof(D3DKMT_QUERYSTATISTICS) on AMD64
_D3DKMT_TYPE_NODE = 5              # D3DKMT_QUERYSTATISTICS_NODE
_D3DKMT_RUNNING_TIME = 24           # QueryResult.NodeInformation.GlobalInformation.RunningTime
_D3DKMT_QUERY_NODE = 0x320          # Anonymous.QueryNode.NodeId
_CUDA_PDH_PATTERN = r"\GPU Engine(*)\Utilization Percentage"
_CUDA_NODE_RE = re.compile(
    r"luid_0x([0-9a-fA-F]+)_0x([0-9a-fA-F]+)_phys_(\d+)_eng_(\d+)_engtype_(\w+)",
    re.IGNORECASE,
)
_CUDA_ENGINE_TYPES = {"cuda"}


def _ps_exe() -> str:
    return str(Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe")


def _refresh_disk_io(drive: str) -> None:
    global _DISK_IO_BUSY
    if os.name != "nt":
        return
    with _DISK_IO_LOCK:
        if _DISK_IO_BUSY:
            return
        _DISK_IO_BUSY = True
    def worker() -> None:
        global _DISK_IO_BUSY
        sample: dict[str, float] = {}
        try:
            letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
            specs = []
            for ch in letters:
                p = f"{ch}:\\"
                if not os.path.exists(p):
                    continue
                for name, key in (("Disk Read Bytes/sec", "read"), ("Disk Write Bytes/sec", "write"), ("% Disk Time", "busy")):
                    specs.append((f"\\LogicalDisk({ch}:)\\{name}", key, ch + ":"))
            if not specs:
                return
            targets = ",".join(f"'{s[0]}'" for s in specs)
            script = (
                "$s=Get-Counter -Counter " + targets + " -ErrorAction SilentlyContinue; "
                "if($s){$s.CounterSamples|ForEach-Object{ $_.Path+'|'+[math]::Round($_.CookedValue,2) }}"
            )
            proc = subprocess.run(
                [_ps_exe(), "-NoProfile", "-NonInteractive", "-Command", script],
                capture_output=True, text=True, timeout=8,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            key_map = {s[0].lower(): (s[1], s[2]) for s in specs}
            for line in (proc.stdout or "").splitlines():
                if "|" not in line:
                    continue
                path, _, val = line.rpartition("|")
                path_low = path.strip().lower()
                for counter_path, (metric, drv) in key_map.items():
                    if counter_path in path_low:
                        try:
                            num = float(val)
                        except ValueError:
                            continue
                        if metric == "busy":
                            sample[drv + "_busy"] = max(0.0, min(100.0, num / max(os.cpu_count() or 1, 1)))
                        else:
                            sample[drv + "_" + metric] = round(num / 1024 / 1024, 2)
                        break
            with _DISK_IO_LOCK:
                _DISK_IO.clear()
                _DISK_IO.update(sample)
        except Exception:
            pass
        finally:
            with _DISK_IO_LOCK:
                _DISK_IO_BUSY = False
    threading.Thread(target=worker, daemon=True, name="jv-disk-io").start()


def _filetime_to_float(ft: wintypes.FILETIME) -> float:
    return float((ft.dwHighDateTime << 32) | ft.dwLowDateTime)


_CPU_NAME: str = ""


def cpu_name() -> str:
    """CPU model string from the registry, cached for the whole session."""
    global _CPU_NAME
    if _CPU_NAME:
        return _CPU_NAME
    if os.name == "nt" and winreg is not None:
        try:
            with winreg.OpenKey(
                winreg.HKEY_LOCAL_MACHINE,
                r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
            ) as key:
                raw, _ = winreg.QueryValueEx(key, "ProcessorNameString")
                name = re.sub(r"\s+", " ", str(raw)).strip()
                if name:
                    _CPU_NAME = name
        except Exception:
            pass
    return _CPU_NAME


def _cpu_usage() -> float:
    global _LAST_CPU
    if os.name != "nt":
        try:
            return round(os.times().system / max(os.times().user + os.times().system, 1e-6) * 100, 1)
        except Exception:
            return 0.0
    try:
        kernel = wintypes.FILETIME()
        idle = wintypes.FILETIME()
        user = wintypes.FILETIME()
        ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user))
        idle_f = _filetime_to_float(idle)
        total_f = _filetime_to_float(kernel) + _filetime_to_float(user)
        now = (total_f - idle_f, total_f)
        prev = _LAST_CPU
        _LAST_CPU = now
        if not prev or now[1] <= prev[1]:
            return 0.0
        busy_d = now[0] - prev[0]
        total_d = now[1] - prev[1]
        usage = busy_d / total_d * 100.0 if total_d > 0 else 0.0
        return round(max(0.0, min(100.0, usage)), 1)
    except Exception:
        return 0.0


def _refresh_cpu_extra() -> None:
    global _CPU_EXTRA_BUSY
    if os.name != "nt":
        return
    with _CPU_EXTRA_LOCK:
        if _CPU_EXTRA_BUSY:
            return
        _CPU_EXTRA_BUSY = True

    def worker() -> None:
        global _CPU_EXTRA_BUSY
        out: dict[str, Any] = {"freq_mhz": 0.0, "temp_c": 0, "power_w": 0.0}
        try:
            ps = _ps_exe()
            # CurrentClockSpeed is reliable on desktop CPUs. Temperature and
            # package power have no standard Windows source and stay at 0.
            script = (
                "$p = Get-WmiObject Win32_Processor | Select-Object -First 1; "
                "if ($p) { Write-Output ('FREQ=' + $p.CurrentClockSpeed) }; "
                "$t = Get-WmiObject -Namespace root/wmi -Class MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue; "
                "if ($t) { $v = ($t | Select-Object -First 1).CurrentTemperature; if ($v) { Write-Output ('TEMP=' + [math]::Round(($v / 10) - 273.15)) } }"
            )
            r = subprocess.run(
                [ps, "-NoProfile", "-NonInteractive", "-Command", script],
                capture_output=True, text=True, timeout=4,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            for line in (r.stdout or "").splitlines():
                line = line.strip()
                if line.startswith("FREQ="):
                    try:
                        out["freq_mhz"] = float(line.split("=", 1)[1])
                    except ValueError:
                        pass
                elif line.startswith("TEMP="):
                    try:
                        out["temp_c"] = int(float(line.split("=", 1)[1]))
                    except ValueError:
                        pass
        except Exception:
            pass
        with _CPU_EXTRA_LOCK:
            _CPU_EXTRA.update(out)
            _CPU_EXTRA_BUSY = False

    threading.Thread(target=worker, name="jeek-cpu-extra", daemon=True).start()


_SPILL_CACHE: dict[str, Any] = {"ts": 0.0, "gb": 0.0}
_SPILL_TTL = 1.0


def spill_used_gb() -> float:
    """Tela's own --spill-dir weight-swap usage in GB (not Windows pagefile)."""
    now = time.monotonic()
    if now - float(_SPILL_CACHE["ts"]) < _SPILL_TTL:
        return float(_SPILL_CACHE["gb"])
    try:
        from jeekvision.core.config import load_config
        from jeekvision.core.state import DEFAULT_SPILL_DIR
        raw = str((load_config() or {}).get("spill_dir") or "").strip()
        root = Path(raw) if raw else DEFAULT_SPILL_DIR
        total = 0
        if root.is_dir():
            for dirpath, _dirs, files in os.walk(root):
                for fn in files:
                    try:
                        total += os.stat(os.path.join(dirpath, fn)).st_size
                    except OSError:
                        pass
        gb = round(total / 1024**3, 2)
    except Exception:
        gb = 0.0
    _SPILL_CACHE.update(ts=now, gb=gb)
    return gb


def memory_info() -> dict[str, Any]:
    out: dict[str, Any] = {
        "total_gb": 0.0, "avail_gb": 0.0, "used_gb": 0.0, "usage": 0.0,
        "commit_total_gb": 0.0, "commit_avail_gb": 0.0,
        "pagefile_gb": 0.0, "pagefile_used_gb": 0.0, "pagefile_used_pct": 0.0,
    }
    if os.name != "nt":
        try:
            import psutil  # type: ignore
            vm = psutil.virtual_memory()
            out.update(total_gb=round(vm.total / 1024**3, 1),
                       avail_gb=round(vm.available / 1024**3, 1),
                       used_gb=round(vm.used / 1024**3, 1), usage=float(vm.percent))
        except Exception:
            pass
        return out
    try:
        st = _MEMORYSTATUSEX()
        st.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
            out["total_gb"] = round(st.ullTotalPhys / 1024**3, 1)
            out["avail_gb"] = round(st.ullAvailPhys / 1024**3, 1)
            out["used_gb"] = round(out["total_gb"] - out["avail_gb"], 1)
            out["usage"] = round(st.dwMemoryLoad / 100.0, 3) * 100.0
            out["commit_total_gb"] = round(st.ullTotalPageFile / 1024**3, 1)
            out["commit_avail_gb"] = round(st.ullAvailPageFile / 1024**3, 1)
            # ullTotalPageFile - ullTotalPhys is the configured Windows pagefile
            # size; Tela's --spill-dir swap folder is separate and not included.
            pf_gb = max(0.0, (st.ullTotalPageFile - st.ullTotalPhys) / 1024**3)
            out["pagefile_gb"] = round(pf_gb, 1)
            pf_pct = _pagefile_pct()
            out["pagefile_used_pct"] = round(pf_pct, 1)
            out["pagefile_used_gb"] = round(pf_gb * pf_pct / 100.0, 1)
    except Exception:
        pass
    return out


_MEDIA_MAP: dict[str, dict[str, str]] = {}
_MEDIA_TTL = 3600.0
_MEDIA_TS = 0.0

# Static hardware facts (drive media/bus, physical disk layout) never change at
# runtime but cost ~3s of PowerShell/WMI on every cold start. Persist them to
# data/hw_cache.json so the next launch reads a JSON file instead of spawning
# PowerShell. Identity keys let us invalidate when hardware actually changes.
_HW_CACHE_TTL = 30 * 24 * 3600.0  # 30 days; identity check handles real changes
_HW_CACHE_LOCK = threading.Lock()
_HW_CACHE_FILE: Path | None = None


def _hw_cache_path() -> Path:
    global _HW_CACHE_FILE
    if _HW_CACHE_FILE is None:
        root = Path(__file__).resolve().parent.parent  # JeekVision/
        _HW_CACHE_FILE = root / "data" / "hw_cache.json"
    return _HW_CACHE_FILE


def _drive_identity() -> str:
    """Cheap signature of the drive-letter set; used to invalidate the cache."""
    letters = "".join(l for l in "CDEFGHIJKLMNOPQRSTUVWXYZ" if os.path.exists(f"{l}:\\"))
    return letters


def _hw_cache_read() -> dict[str, Any]:
    try:
        p = _hw_cache_path()
        if not p.is_file():
            return {}
        raw = json.loads(p.read_text(encoding="utf-8"))
        if float(raw.get("ts", 0)) <= time.time() - _HW_CACHE_TTL:
            return {}
        if str(raw.get("drives", "")) != _drive_identity():
            return {}
        return raw
    except Exception:
        return {}


def _hw_cache_write(media_map: dict[str, dict[str, str]] | None = None,
                    disk_map: dict[int, dict[str, str]] | None = None) -> None:
    """Merge one probe result into the persisted cache (both probes share a file)."""
    with _HW_CACHE_LOCK:
        try:
            p = _hw_cache_path()
            p.parent.mkdir(parents=True, exist_ok=True)
            payload: dict[str, Any] = {}
            if p.is_file():
                try:
                    payload = json.loads(p.read_text(encoding="utf-8"))
                except Exception:
                    payload = {}
            payload["ts"] = time.time()
            payload["drives"] = _drive_identity()
            if media_map:
                payload["media"] = media_map
            if disk_map:
                payload["disks"] = {str(k): v for k, v in disk_map.items()}
            tmp = p.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            tmp.replace(p)
        except Exception:
            pass


def _probe_media_map() -> dict[str, dict[str, str]]:
    """Resolve drive letter -> {media, bus}; disk cache first, WMI only on miss."""
    global _MEDIA_MAP, _MEDIA_TS
    now = time.monotonic()
    if _MEDIA_MAP and now - _MEDIA_TS < _MEDIA_TTL:
        return _MEDIA_MAP
    if os.name != "nt":
        return _MEDIA_MAP
    cached = _hw_cache_read().get("media") or {}
    if cached:
        _MEDIA_MAP = {str(k): dict(v) for k, v in cached.items() if isinstance(v, dict)}
        _MEDIA_TS = now
        return _MEDIA_MAP
    script = (
        "$p=Get-Partition -ErrorAction SilentlyContinue|? DriveLetter; "
        "$d=Get-PhysicalDisk -ErrorAction SilentlyContinue; "
        "foreach($x in $p){$disk=$d|? DeviceId -eq $x.DiskNumber; "
        "if($disk){$x.DriveLetter+'|'+$disk.MediaType+'|'+$disk.BusType}}"
    )
    try:
        proc = subprocess.run(
            [_ps_exe(), "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True, text=True, timeout=6,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        mapping: dict[str, dict[str, str]] = {}
        for line in (proc.stdout or "").splitlines():
            parts = line.strip().split("|")
            if len(parts) < 3:
                continue
            letter, media, bus = parts[0].strip().upper(), parts[1].strip(), parts[2].strip()
            media = "SSD" if media.lower() == "ssd" else ("HDD" if media.lower() == "hdd" else "")
            bus = "NVMe" if bus.lower() == "nvme" else ("SATA" if bus.lower() == "sata" else "")
            mapping[letter] = {"media": media, "bus": bus}
        if mapping:
            _MEDIA_MAP = mapping
            _MEDIA_TS = now
            _hw_cache_write(media_map=mapping)
    except Exception:
        pass
    return _MEDIA_MAP


def physical_disks() -> list[dict[str, Any]]:
    """Return physical disks with drive-letter mapping, media and bus type."""
    global _DISK_MAP, _DISK_MAP_TS
    now = time.monotonic()
    if not _DISK_MAP or now - _DISK_MAP_TS >= _DISK_MAP_TTL:
        if os.name == "nt":
            cached = _hw_cache_read().get("disks") or {}
            if cached:
                _DISK_MAP = {int(k): dict(v) for k, v in cached.items() if str(k).lstrip("-").isdigit() and isinstance(v, dict)}
                _DISK_MAP_TS = now
            else:
                script = (
                    "$p=Get-Partition -ErrorAction SilentlyContinue|? DriveLetter; "
                    "$d=Get-PhysicalDisk -ErrorAction SilentlyContinue|Sort-Object DeviceId; "
                    "foreach($dk in $d){"
                    "$letters=@($p|?{$_.DiskNumber -eq [int]$dk.DeviceId}|%{$_.DriveLetter})-join ','; "
                    "$dk.DeviceId+'|'+$letters+'|'+[string]$dk.MediaType+'|'+[string]$dk.BusType+'|'+[string]$dk.FriendlyName}"
                )
                try:
                    proc = subprocess.run(
                        [_ps_exe(), "-NoProfile", "-NonInteractive", "-Command", script],
                        capture_output=True, text=True, timeout=8,
                        creationflags=subprocess.CREATE_NO_WINDOW,
                    )
                    mapping: dict[int, dict[str, str]] = {}
                    for line in (proc.stdout or "").splitlines():
                        parts = line.strip().split("|")
                        if len(parts) < 3:
                            continue
                        try:
                            idx = int(parts[0].strip())
                        except ValueError:
                            continue
                        letters = parts[1].strip()
                        media = "SSD" if parts[2].strip().lower() == "ssd" else ("HDD" if parts[2].strip().lower() == "hdd" else "")
                        bus = "NVMe" if parts[3].strip().lower() == "nvme" else ("SATA" if parts[3].strip().lower() == "sata" else "")
                        name = parts[4].strip() if len(parts) > 4 else ""
                        mapping[idx] = {"letters": letters, "media": media, "bus": bus, "name": name}
                    if mapping:
                        _DISK_MAP = mapping
                        _DISK_MAP_TS = now
                        _hw_cache_write(disk_map=mapping)
                except Exception:
                    pass
    rows: list[dict[str, Any]] = []
    for idx, meta in sorted(_DISK_MAP.items()):
        row: dict[str, Any] = {"index": idx, **meta, "total_gb": 0.0}
        total = 0.0
        for letter in [x.strip() for x in str(meta.get("letters", "")).split(",") if x.strip()]:
            try:
                root = f"{letter}:\\" if os.name == "nt" else letter
                total += shutil.disk_usage(root).total / 1024**3
            except Exception:
                continue
        row["total_gb"] = round(total, 1)
        rows.append(row)
    return rows


def _read_phys_perf(handle: Any) -> _DISK_PERFORMANCE | None:
    perf = _DISK_PERFORMANCE()
    returned = ctypes.c_uint32()
    ok = ctypes.windll.kernel32.DeviceIoControl(
        handle, _IOCTL_DISK_PERFORMANCE, None, 0,
        ctypes.byref(perf), ctypes.sizeof(perf), ctypes.byref(returned), None,
    )
    if not ok or returned.value != ctypes.sizeof(perf):
        return None
    return perf if perf.QueryTime > 0 and perf.IdleTime >= 0 else None


def _refresh_phys_io() -> None:
    global _PHYS_IO_BUSY
    if os.name != "nt":
        return
    with _PHYS_IO_LOCK:
        if _PHYS_IO_BUSY:
            return
        _PHYS_IO_BUSY = True

    def worker() -> None:
        global _PHYS_IO_BUSY
        try:
            for disk in physical_disks():
                idx = disk["index"]
                prev = _PHYS_IO.get(idx)
                handle = ctypes.windll.kernel32.CreateFileW(
                    f"\\\\.\\PhysicalDrive{idx}", 0, 7, None, 3, 0, None,
                )
                if handle in (-1, 0xFFFFFFFF):
                    continue
                try:
                    cur = _read_phys_perf(handle)
                finally:
                    ctypes.windll.kernel32.CloseHandle(handle)
                if cur is None:
                    continue
                sample: dict[str, float] = {}
                if prev:
                    dq = cur.QueryTime - prev["qt"]
                    if dq > 0:
                        di = max(0.0, float(cur.IdleTime - prev["idle"]))
                        sample["active"] = round(max(0.0, min(100.0, (1.0 - di / dq) * 100.0)), 1)
                        sample["read_mbps"] = round(max(0.0, float(cur.BytesRead - prev["read"])) / dq * 10.0, 1)
                        sample["write_mbps"] = round(max(0.0, float(cur.BytesWritten - prev["write"])) / dq * 10.0, 1)
                sample["qt"] = float(cur.QueryTime)
                sample["idle"] = float(cur.IdleTime)
                sample["read"] = float(cur.BytesRead)
                sample["write"] = float(cur.BytesWritten)
                with _PHYS_IO_LOCK:
                    _PHYS_IO[idx] = sample
        except Exception:
            pass
        finally:
            with _PHYS_IO_LOCK:
                _PHYS_IO_BUSY = False

    threading.Thread(target=worker, name="jeek-phys-disk", daemon=True).start()


def disk_info(drive: str = "") -> dict[str, Any]:
    out: dict[str, Any] = {"drive": "", "total_gb": 0.0, "free_gb": 0.0,
                           "used_gb": 0.0, "usage": 0.0, "ok": False,
                           "read_mbps": 0.0, "write_mbps": 0.0, "active": 0.0,
                           "media": "", "bus": ""}
    target = (drive or "C:").strip()
    if len(target) == 1:
        target += ":"
    root = f"{target.rstrip(':')}:\\" if os.name == "nt" else target
    out["drive"] = target.upper()
    try:
        usage = shutil.disk_usage(root)
        total = usage.total / 1024**3
        free = usage.free / 1024**3
        out.update(total_gb=round(total, 1), free_gb=round(free, 1),
                   used_gb=round(total - free, 1),
                   usage=round((total - free) / total * 100.0, 1) if total > 0 else 0.0,
                   ok=True)
    except Exception:
        pass
    with _DISK_IO_LOCK:
        out["read_mbps"] = _DISK_IO.get(target.upper() + "_read", 0.0)
        out["write_mbps"] = _DISK_IO.get(target.upper() + "_write", 0.0)
        out["active"] = _DISK_IO.get(target.upper() + "_busy", 0.0)
    letter = target.rstrip(":").upper()
    info = _probe_media_map().get(letter, {})
    out["media"] = info.get("media", "")
    out["bus"] = info.get("bus", "")
    return out


def _find_nvidia_smi() -> str | None:
    smi = shutil.which("nvidia-smi")
    if smi:
        return smi
    if os.name == "nt":
        candidate = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "nvidia-smi.exe"
        if candidate.is_file():
            return str(candidate)
    return None


def _cuda_nodes() -> list[tuple[int, int, int]]:
    """Locate the CUDA compute node (engtype_Cuda) via PDH instance names."""
    nodes: list[tuple[int, int, int]] = []
    if os.name != "nt":
        return nodes
    try:
        pdh = ctypes.windll.pdh
        pdh.PdhExpandWildCardPathW.argtypes = [
            ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_wchar_p,
            ctypes.POINTER(wintypes.DWORD), wintypes.DWORD,
        ]
        pdh.PdhExpandWildCardPathW.restype = ctypes.c_long
        size = wintypes.DWORD(0)
        pdh.PdhExpandWildCardPathW(None, _CUDA_PDH_PATTERN, None, ctypes.byref(size), 0)
        if size.value <= 0:
            return nodes
        buf = ctypes.create_unicode_buffer(size.value + 64)
        if pdh.PdhExpandWildCardPathW(None, _CUDA_PDH_PATTERN, buf, ctypes.byref(size), 0) != 0:
            return nodes
        raw = ctypes.string_at(buf, size.value * 2).decode("utf-16-le", "ignore")
        primary = None
        for high, low, phys, eng, engine in _CUDA_NODE_RE.findall(raw):
            if int(phys) != 0 or engine.lower() not in _CUDA_ENGINE_TYPES:
                continue  # primary adapter, compute engines only
            luid = (int(low, 16), int(high, 16))
            if primary is None:
                primary = luid
            elif luid != primary:
                continue
            key = (*luid, int(eng))
            if key not in nodes:
                nodes.append(key)
    except Exception:
        pass
    return nodes


def _cuda_running_time(luid_low: int, luid_high: int, node: int) -> int | None:
    """WDDM node running time in 100ns ticks; None when the query fails."""
    try:
        query = ctypes.create_string_buffer(_D3DKMT_QUERY_SIZE)
        struct.pack_into("<I", query, 0, _D3DKMT_TYPE_NODE)
        struct.pack_into("<II", query, 4, luid_low, luid_high & 0xFFFFFFFF)
        struct.pack_into("<I", query, _D3DKMT_QUERY_NODE, node)
        gdi = ctypes.windll.gdi32
        gdi.D3DKMTQueryStatistics.argtypes = [ctypes.c_void_p]
        gdi.D3DKMTQueryStatistics.restype = ctypes.c_long
        if gdi.D3DKMTQueryStatistics(ctypes.byref(query)) < 0:
            return None
        return int(struct.unpack_from("<q", query, _D3DKMT_RUNNING_TIME)[0])
    except Exception:
        return None


def _cuda_worker() -> None:
    global _CUDA_ENG
    nodes = _cuda_nodes()
    nodes_ts = time.monotonic()
    previous: dict[tuple[int, int, int], tuple[int, float]] = {}
    while True:
        now = time.monotonic()
        if not nodes or now - nodes_ts >= 15.0:
            found = _cuda_nodes()
            if found:
                nodes = found
            nodes_ts = now
        values: list[float] = []
        for key in nodes:
            running = _cuda_running_time(*key)
            if running is None:
                continue
            old = previous.get(key)
            if old is not None:
                elapsed = now - old[1]
                if elapsed > 0.05 and running >= old[0]:
                    pct = (running - old[0]) / (elapsed * 1e7) * 100.0
                    values.append(max(0.0, min(100.0, pct)))
            previous[key] = (running, now)
        with _CUDA_ENG_LOCK:
            if values:
                _CUDA_ENG = {"value": round(min(100.0, max(values)), 1), "ok": True}
        time.sleep(1.0)


def cuda_engine_usage() -> float:
    """CUDA-engine utilization from the WDDM node counter, 0 until first sample."""
    global _CUDA_THREAD_STARTED
    if os.name != "nt":
        return 0.0
    with _CUDA_ENG_LOCK:
        if not _CUDA_THREAD_STARTED:
            _CUDA_THREAD_STARTED = True
            threading.Thread(target=_cuda_worker, name="jeek-cuda-node", daemon=True).start()
        return float(_CUDA_ENG.get("value", 0.0)) if _CUDA_ENG.get("ok") else 0.0


def gpu_info() -> dict[str, Any]:
    out: dict[str, Any] = {"name": "", "usage": 0.0, "cuda_usage": 0.0,
                           "mem_bus_usage": 0.0, "vram_used_gb": 0.0,
                           "vram_total_gb": 0.0, "temp_c": 0, "power_w": 0.0, "ok": False}
    smi = _find_nvidia_smi()
    if not smi:
        return out
    try:
        proc = subprocess.run(
            [smi, "--query-gpu=name,utilization.gpu,utilization.memory,memory.used,memory.total,temperature.gpu,power.draw",
             "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=3,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        line = (proc.stdout or "").strip().splitlines()[0]
        parts = [p.strip() for p in line.split(",")]
        if len(parts) >= 7:
            out["name"] = parts[0]
            gpu_util = float(parts[1]) if parts[1] not in ("[N/A]", "") else 0.0
            mem_util = float(parts[2]) if parts[2] not in ("[N/A]", "") else 0.0
            out["usage"] = gpu_util
            # CUDA column must show the CUDA engine only. Never fall back to
            # utilization.gpu: that counter includes desktop/3D rendering and
            # reads non-zero with no AI job, which would make CUDA look fake.
            out["cuda_usage"] = round(cuda_engine_usage(), 1)
            out["mem_bus_usage"] = mem_util
            out["vram_used_gb"] = round(float(parts[3]) / 1024.0, 1)
            out["vram_total_gb"] = round(float(parts[4]) / 1024.0, 1)
            out["temp_c"] = int(float(parts[5]))
            out["power_w"] = round(float(parts[6]), 1) if parts[6] not in ("[N/A]", "") else 0.0
            out["ok"] = True
    except Exception:
        pass
    return out


def snapshot(disk: str = "") -> dict[str, Any]:
    now = time.monotonic()
    cached = _CACHE["data"]
    if cached and now - float(_CACHE["ts"]) < _CACHE_TTL and cached.get("disk_drive") == (disk or "C:").strip().upper():
        return cached
    if os.name == "nt" and (not _DISK_IO or now - float(_CACHE.get("disk_io_ts", 0)) >= _DISK_IO_TTL):
        _refresh_disk_io(disk)
        _CACHE["disk_io_ts"] = now
    if os.name == "nt" and (not _CPU_EXTRA.get("freq_mhz") or now - float(_CACHE.get("cpu_extra_ts", 0)) >= _CPU_EXTRA_TTL):
        _refresh_cpu_extra()
        _CACHE["cpu_extra_ts"] = now
    if os.name == "nt" and (not _PHYS_IO or now - float(_CACHE.get("phys_io_ts", 0)) >= _PHYS_IO_TTL):
        _refresh_phys_io()
        _CACHE["phys_io_ts"] = now
    with _CPU_EXTRA_LOCK:
        cpu_extra = dict(_CPU_EXTRA)
    disks = physical_disks()
    with _PHYS_IO_LOCK:
        phys = dict(_PHYS_IO)
    disk_rows: list[dict[str, Any]] = []
    for meta in disks:
        idx = meta["index"]
        io = phys.get(idx, {})
        disk_rows.append({
            **meta,
            "active": io.get("active", 0.0),
            "read_mbps": io.get("read_mbps", 0.0),
            "write_mbps": io.get("write_mbps", 0.0),
        })
    # Selected physical disk: "disk2" style, or legacy drive letter fallback.
    sel = (disk or "").strip().upper()
    sel_idx: int | None = None
    if sel.startswith("DISK"):
        try:
            sel_idx = int(sel[4:])
        except ValueError:
            sel_idx = None
    if sel_idx is None:
        for row in disk_rows:
            if sel and sel.rstrip(":") in [x.strip().upper() for x in row["letters"].split(",")]:
                sel_idx = row["index"]
                break
    sel_row = next((r for r in disk_rows if r["index"] == sel_idx), None)
    if sel_row:
        disk_view = {
            "drive": f"disk{sel_row['index']}",
            "letters": sel_row["letters"],
            "media": sel_row["media"], "bus": sel_row["bus"], "name": sel_row["name"],
            "total_gb": sel_row.get("total_gb", 0.0),
            "active": sel_row["active"], "read_mbps": sel_row["read_mbps"],
            "write_mbps": sel_row["write_mbps"], "ok": True,
        }
    else:
        disk_view = disk_info(disk)
    data: dict[str, Any] = {
        "ts": int(time.time() * 1000),
        "disk_drive": sel or "C:",
        "cpu": {"usage": _cpu_usage(), "cores": os.cpu_count() or 0, "name": cpu_name(), **cpu_extra},
        "memory": {**memory_info(), "spill_used_gb": spill_used_gb()},
        "disk": disk_view,
        "disks": disk_rows,
        "gpu": gpu_info(),
    }
    _CACHE["ts"] = now
    _CACHE["data"] = data
    return data
