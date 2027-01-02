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
import urllib.parse
import urllib.request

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
from System.Drawing import Bitmap, Color, ContentAlignment, Font, FontStyle, Icon, Size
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

ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
FLAG = os.path.join(ROOT, "data", "window_ready.txt")
ICO, PNG = "", ""
for _dir in (HERE, os.path.join(HERE, "..", "..", "launcher")):
    if not ICO and os.path.isfile(os.path.join(_dir, "logo.ico")):
        ICO = os.path.join(_dir, "logo.ico")
    if not PNG and os.path.isfile(os.path.join(_dir, "logo.png")):
        PNG = os.path.join(_dir, "logo.png")

C_BG = Color.FromArgb(250, 248, 255)
C_PURPLE = Color.FromArgb(124, 58, 237)
C_SOFT = Color.FromArgb(238, 231, 255)
C_INK = Color.FromArgb(30, 24, 51)
C_INK2 = Color.FromArgb(90, 81, 112)
C_RED = Color.FromArgb(220, 38, 38)
C_BTN = Color.FromArgb(243, 240, 250)


def _mark_ready() -> None:
    try:
        os.makedirs(os.path.dirname(FLAG), exist_ok=True)
        with open(FLAG, "w", encoding="ascii") as f:
            f.write(str(int(time.time())))
    except OSError:
        pass


def _logo_image():
    if PNG:
        return Bitmap(PNG)
    if ICO:
        return Icon(ICO).ToBitmap()
    return None


def _add_pic(container, left, top, size):
    pic = WinForms.PictureBox()
    pic.Left, pic.Top, pic.Width, pic.Height = left, top, size, size
    pic.SizeMode = WinForms.PictureBoxSizeMode.Zoom
    img = _logo_image()
    if img is not None:
        pic.Image = img
    container.Controls.Add(pic)
    return pic


def _button(text, left, primary, result=None):
    btn = WinForms.Button()
    btn.Text = text
    btn.Left, btn.Top, btn.Width, btn.Height = left, 166, 76, 32
    btn.FlatStyle = WinForms.FlatStyle.Flat
    btn.FlatAppearance.BorderSize = 0
    btn.BackColor = C_RED if primary else C_BTN
    btn.ForeColor = Color.White if primary else C_INK
    if result is not None:
        btn.DialogResult = result
    return btn


def _confirm_close():
    """与启动器、全局设置同风格的绘制确认框，不用原生 MessageBox。"""
    dlg = WinForms.Form()
    dlg.Text = "关闭吉客视界"
    dlg.FormBorderStyle = WinForms.FormBorderStyle.FixedDialog
    dlg.StartPosition = WinForms.FormStartPosition.CenterScreen
    dlg.MaximizeBox = False
    dlg.MinimizeBox = False
    dlg.ShowInTaskbar = False
    dlg.ClientSize = Size(440, 224)
    dlg.BackColor = C_BG
    if ICO:
        dlg.Icon = Icon(ICO)

    bar = WinForms.Panel()
    bar.Dock = WinForms.DockStyle.Top
    bar.Height = 3
    bar.BackColor = C_RED
    dlg.Controls.Add(bar)

    _add_pic(dlg, 24, 28, 44)
    title = WinForms.Label()
    title.Text = "关闭吉客视界"
    title.Left, title.Top, title.Width, title.Height = 82, 26, 330, 28
    title.Font = Font("Microsoft YaHei UI", 15, FontStyle.Bold)
    title.ForeColor = C_INK
    dlg.Controls.Add(title)

    body = WinForms.Label()
    body.Text = "确认关闭后端服务与窗口吗？\n所有正在运行的任务将被停止。"
    body.Left, body.Top, body.Width, body.Height = 82, 60, 330, 64
    body.Font = Font("Microsoft YaHei UI", 11)
    body.ForeColor = C_INK2
    dlg.Controls.Add(body)

    ok = _button("确认关闭", 354, True, WinForms.DialogResult.OK)
    cancel = _button("取消", 274, False, WinForms.DialogResult.Cancel)
    dlg.Controls.Add(ok)
    dlg.Controls.Add(cancel)
    dlg.AcceptButton = ok
    dlg.CancelButton = cancel
    return dlg.ShowDialog() == WinForms.DialogResult.OK


def _blend(fg, bg, alpha):
    return Color.FromArgb(
        int(round(fg.R * alpha + bg.R * (1 - alpha))),
        int(round(fg.G * alpha + bg.G * (1 - alpha))),
        int(round(fg.B * alpha + bg.B * (1 - alpha))),
    )


_TIMERS = []


def _add_progress(container, left, top, width):
    """三段残像往复进度条：实心领跑，75% / 50% 两道延迟残像跟随，到端点折返。"""
    track = WinForms.Panel()
    track.Left, track.Top, track.Width, track.Height = left, top, width, 4
    track.BackColor = C_SOFT
    thumb_w = 44
    max_pos = max(1, width - thumb_w)
    ghosts = []
    for alpha in (0.50, 0.75, 1.0):
        p = WinForms.Panel()
        p.Left, p.Top, p.Width, p.Height = 0, 0, thumb_w, 4
        p.BackColor = _blend(C_PURPLE, C_SOFT, alpha)
        track.Controls.Add(p)
        ghosts.append(p)
    container.Controls.Add(track)

    lag1, lag2 = 3, 6
    history = [0] * (lag2 + 1)
    state = [0]
    timer = WinForms.Timer()
    timer.Interval = 60

    def _tick(_sender, _e):
        t = state[0]
        cycle = max_pos * 2
        q = (t * 6) % cycle
        pos = q if q <= max_pos else cycle - q
        history[t % len(history)] = pos
        ghosts[2].Left = pos
        ghosts[1].Left = history[(t - lag1) % len(history)]
        ghosts[0].Left = history[(t - lag2) % len(history)]
        state[0] = t + 1

    timer.Tick += _tick
    timer.Start()
    _TIMERS.append(timer)
    return timer


def _show_closing_overlay(form):
    """确认后先展示统一风格的关闭前画面，再通知后端退出。"""
    panel = WinForms.Panel()
    panel.Dock = WinForms.DockStyle.Fill
    panel.BackColor = C_BG

    bar = WinForms.Panel()
    bar.Dock = WinForms.DockStyle.Top
    bar.Height = 3
    bar.BackColor = C_PURPLE
    panel.Controls.Add(bar)

    cx = form.ClientSize.Width // 2
    cy = form.ClientSize.Height // 2
    _add_pic(panel, cx - 32, cy - 92, 64)
    title = WinForms.Label()
    title.Text = "吉客视界正在关闭…"
    title.Left, title.Top, title.Width, title.Height = 0, cy - 16, form.ClientSize.Width, 30
    title.TextAlign = ContentAlignment.MiddleCenter
    title.Font = Font("Microsoft YaHei UI", 17, FontStyle.Bold)
    title.ForeColor = C_INK
    panel.Controls.Add(title)

    sub = WinForms.Label()
    sub.Text = "后端与窗口将一并关闭"
    sub.Left, sub.Top, sub.Width, sub.Height = 0, cy + 20, form.ClientSize.Width, 24
    sub.TextAlign = ContentAlignment.MiddleCenter
    sub.Font = Font("Microsoft YaHei UI", 11)
    sub.ForeColor = C_INK2
    panel.Controls.Add(sub)

    _add_progress(panel, cx - 110, cy + 60, 220)

    form.Controls.Add(panel)
    panel.BringToFront()
    WinForms.Application.DoEvents()


def create():
    form = WinForms.Form()
    form.Text = "吉客视界"
    form.Width, form.Height = 1600, 900
    form.StartPosition = WinForms.FormStartPosition.CenterScreen
    if ICO:
        form.Icon = Icon(ICO)

    close_started = [False]

    def _on_closing(_sender, e):
        if close_started[0]:
            e.Cancel = True
            return
        try:
            confirmed = _confirm_close()
        except Exception:
            # 自绘确认框异常时退回原生 MessageBox，保证仍能退出
            confirmed = WinForms.MessageBox.Show(
                "确认关闭后端服务与窗口吗？\n所有正在运行的任务将被停止。",
                "关闭吉客视界",
                WinForms.MessageBoxButtons.OKCancel,
                WinForms.MessageBoxIcon.Question,
            ) == WinForms.DialogResult.OK
        if not confirmed:
            e.Cancel = True
            return
        close_started[0] = True
        e.Cancel = True  # 由后端精确关窗，避免双关竞态
        try:
            _show_closing_overlay(form)
        except Exception:
            pass  # 关闭前画面失败也不能阻断后端关闭链路
        u = urllib.parse.urlparse(args.url)
        req = urllib.request.Request(
            f"{u.scheme}://{u.netloc}/api/app/close",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with opener.open(req, timeout=5):
                return
        except Exception:
            e.Cancel = False  # 后端不可达时允许关窗

    form.FormClosing += _on_closing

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
        _mark_ready()
        wv.EnsureCoreWebView2Async(None)
        threading.Thread(target=_poll, daemon=True).start()

    form.Shown += _on_shown
    WinForms.Application.Run(form)


thread = Thread(ThreadStart(create))
thread.SetApartmentState(ApartmentState.STA)
thread.Start()
while thread.IsAlive:
    thread.Join(500)
