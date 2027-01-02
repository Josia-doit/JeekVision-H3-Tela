# -*- coding: utf-8 -*-
"""重编译启动器前优雅关闭正在运行的 JeekVision（复用 /api/app/close 的 409 任务保护）。"""
import urllib.request

opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
for port in range(17890, 17920):
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/app/close",
        data=b"{}", headers={"Content-Type": "application/json"}, method="POST",
    )
    try:
        with opener.open(req, timeout=1):
            print(f"[INFO] 已请求关闭 127.0.0.1:{port}")
            break
    except Exception:
        pass
