# -*- coding: utf-8 -*-
"""WebView2 薄壳宿主：STA 线程 WinForms + 内置 WebView2 托管控件。

WinForms/WebView2 必须在 STA 线程初始化，否则 CoreWebView2 永不就绪；
管理员账户下渲染进程需 --no-sandbox。宿主命令行带 --jv-wv2-host，
供更新重启时按进程树精确关窗，不碰用户自己的浏览器。
"""
import argparse
import os
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
LIB = os.path.join(HERE, "lib")
os.environ["Path"] += ";" + LIB

import clr
clr.AddReference("System.Windows.Forms")
clr.AddReference("System.Drawing")
clr.AddReference("System.Threading")
clr.AddReference(os.path.join(LIB, "Microsoft.Web.WebView2.Core.dll"))
clr.AddReference(os.path.join(LIB, "Microsoft.Web.WebView2.WinForms.dll"))

import System.Windows.Forms as WinForms
from System import Action
from System.Threading import ApartmentState, Thread, ThreadStart
from Microsoft.Web.WebView2.WinForms import CoreWebView2CreationProperties, WebView2

ap = argparse.ArgumentParser()
ap.add_argument("--url", required=True)
ap.add_argument("--storage", required=True)
ap.add_argument("--cdp-port", type=int, default=0)
ap.add_argument("--browser-executable-folder", default="")
ap.add_argument("--jv-wv2-host", action="store_true")
args = ap.parse_args()
os.makedirs(args.storage, exist_ok=True)


def create():
    form = WinForms.Form()
    form.Text = "吉客视界"
    form.Width, form.Height = 1600, 900
    form.StartPosition = WinForms.FormStartPosition.CenterScreen

    wv = WebView2()
    wv.Dock = WinForms.DockStyle.Fill
    props = CoreWebView2CreationProperties()
    props.UserDataFolder = os.path.abspath(args.storage)
    if args.browser_executable_folder:
        props.BrowserExecutableFolder = os.path.abspath(args.browser_executable_folder)
    extra = "--no-sandbox"
    if args.cdp_port > 0:
        extra += f" --remote-debugging-port={args.cdp_port}"
    props.AdditionalBrowserArguments = extra
    wv.CreationProperties = props
    form.Controls.Add(wv)

    done = [False]

    def _try_nav():
        if done[0]:
            return
        try:
            cwv = wv.CoreWebView2
            if cwv is not None:
                done[0] = True
                cwv.Navigate(args.url)
        except Exception:
            pass

    def _poll():
        for _ in range(100):
            if done[0]:
                return
            try:
                form.BeginInvoke(Action(_try_nav))
            except Exception:
                pass
            time.sleep(0.2)

    def _on_shown(_sender, _e):
        wv.EnsureCoreWebView2Async(None)
        threading.Thread(target=_poll, daemon=True).start()

    form.Shown += _on_shown
    WinForms.Application.Run(form)


thread = Thread(ThreadStart(create))
thread.SetApartmentState(ApartmentState.STA)
thread.Start()
while thread.IsAlive:
    thread.Join(500)
