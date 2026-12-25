# 吉客视界 更新系统规范

本文说明程序本体与 Tela 引擎两套更新机制的触发方式、文件替换流程、重启策略，以及版本演进路线。
面向维护者与发布者；普通用户只需在「设置 → 版本更新设置」里操作。

---

## 一、两套更新，互不混淆

| 对象 | 版本来源 | 通道 | 是否参与程序自更新包 |
| --- | --- | --- | --- |
| 程序本体（吉客视界） | GitHub Release 正式版 | 程序自更新器（整包 / 清单） | 是 |
| Tela 引擎 | **本程序适配版**（`BEST_TELA_VERSION`，如 v0.5.26） | 环境管理 → 引擎下载 | 否（体积太大，不进更新包） |

**核心原则：引擎版本永远跟随本程序的适配版，不跟随 GitHub 最新版。**
例如本程序基于 tela 0.5.21 开发，则下载引擎拉取 0.5.21；用户更新到基于 0.5.22 开发的
程序版本后，环境管理自动下载 0.5.22。这样即使一年后有人下载旧的 0.1.0，也不会误装
已经演进到 0.8.0 的官方引擎导致命令行参数、输出格式、预览协议失配。

---

## 二、程序本体自更新

### 2.1 触发方式

1. **自动**：启动时若 `auto_check_update ≠ false`，静默检查一次（`checkAppUpdate(false, {silent:true})`）。
2. **手动**：设置页「检查更新」按钮 → `checkAppUpdate(true)` → `GET /api/update/check?force=1`。
3. **顶栏版本标签**：点击 `v0.1.7` 标签打开设置页并触发检查。

检查读取 GitHub Releases latest 的元数据；若 API 受限，回退到 `update-manifest.json`
（可用加速镜像）。所有结果带缓存（`CHECK_CACHE_TTL_SEC`），避免频繁请求。

### 2.2 拉取与替换

`POST /api/update/prepare` → 后台任务 `_worker_prepare_update`：

1. 拉取最新 Release 元数据，确认 `update_available`、存在标准压缩包资产、**存在官方 SHA-256**。
   - 缺资产或缺 SHA-256 → 拒绝自动覆盖，提示去 GitHub 手动下载（防供应链风险）。
   - Git 仓库目录 → 拒绝覆盖，提示用 `git pull`。
2. `download_release_archive`：下载更新包，日志每 20% 报一次进度。
3. `validate_update_archive`：校验 SHA-256 + 白名单路径 + 解压体积上限（zip-bomb 防护）+ 必需核心文件齐全。
4. `create_backup`：把当前版本核心文件打包备份（不碰配置、模型、输出作品），保留最近 3 次。
5. `stage_archive_for_apply`：校验通过后解压到暂存区，写 `pending_apply.json`。
6. 前端轮询任务完成后，显示「应用已就绪更新并重启」按钮。

**白名单机制**（`updater.py`）：只覆盖 `run_jeekvision.py` / `requirements.txt` / `START.bat`
及 `jeekvision/`、`docs/` 目录；禁止覆盖 `jeekvision_config.json`、`models/`、`outputs/`、
`python_embeded/`、`bin/` 等用户数据与运行时目录。路径穿越、绝对路径、`..` 一律拒绝。

**单包升级（v0.1.7 起）**：Release 只需上传 `Source-JeekVision-H3-Tela-v<版本>-windows-x86_64.zip`
与 `update-manifest.json`。更新器识别 `Source-` 前缀资产，自动剥离 `JeekVision-H3-Tela/` 顶层目录，
只安装白名单内的程序文件，忽略 README / CHANGELOG / `jeektoolkit/` / `system_prompts/` 等文档与辅助文件；
同时仍兼容旧的扁平更新包。版本比较识别预发布后缀，`0.1.7-beta` 可正常升级到正式版 `0.1.7`。
v0.1.5 及更早版本的更新器不认识此格式，升级到 v0.1.7 时需保留一份过渡用的专用更新包，
从下一个版本起不再需要。

**资产名放宽（v0.1.8 起）**：Release 中的 `.zip` 资产不再要求带 `Source-` / `-update` 前缀，
任意命名的程序源码压缩包都能被识别；仅排除便携整合包、引擎包、模型包、旧名备份等非更新包。
选择优先级为：`update-manifest.json` 指定的 `asset_name` > `Source-` > `jeekvision-` > 其他 `.zip`，
最终能否安装仍由 SHA-256、路径白名单与核心文件校验兜底。

### 2.3 重启策略

`POST /api/update/restart`：

- **托管模式**（`TELA_SUPERVISED=1`，官方启动器）：进程以退出码触发 supervisor，先
  `updater.py --apply` 原子替换文件（失败自动回滚到备份），再重启 worker；前端轮询到新版本后自动刷新页面。
- **独立进程模式**：替换完成后弹覆盖层，提示「请在终端手动重启」，并提供「手动刷新」按钮。

一键回滚：`POST /api/update/rollback` 从备份列表恢复并重启。

### 2.4 更新粒度

当前为**整包下载 + 白名单文件级覆盖**：每次下载完整的 Release 压缩包，校验通过后只覆盖
`run_jeekvision.py` / `requirements.txt` / `START.bat` 及 `jeekvision/`、`docs/` 中白名单内的程序文件，
不触碰用户配置、模型、输出作品、缓存与运行时目录；更新前自动备份，失败自动回滚。
`update-manifest.json` 记录版本号、资产名、大小与整包 SHA-256，供 GitHub API 受限时兜底使用，
不含逐文件哈希，因此不按文件清单单独下载变化文件。

---

## 三、Tela 引擎更新（环境管理）

### 3.1 触发方式

1. 设置页「版本更新设置 → Tela」卡片：检测到本机引擎落后于适配版时，显示
   「前往环境管理下载适配引擎」按钮，一键跳转并展开下载区、自动切到当前显卡该用的标签。
2. 环境管理页：引擎卡片「下载引擎」入口，展开 CUDA 13.4 / CUDA 12.8 / sm75 三个标签。

### 3.2 下载与替换（v0.1.1 起）

`POST /api/env/engine/download/start` → 后台任务 `engine_installer.start`：

1. 版本锁定为 `BEST_TELA_VERSION`，压缩包文件名带版本后缀，如 `tela-cu134-v0.5.26.zip`。
2. 并行测速多个下载源，按速度排序，慢源/失败源自动切换。
3. 校验压缩包路径安全 → 解压到暂存目录 `_engine_stage_new` → **确认 `tela.exe` 存在**。
4. 全部校验通过后，**永久删除旧引擎目录内容（不进回收站，用户明确要求）**。
   - 若旧文件被占用（引擎正在运行）→ 中止替换、保留旧版，日志提示先停掉生成任务。
5. 把新版从暂存目录移入 `engines/`，校验主程序就位。
6. 进入「待确认压缩包」状态，前端弹出询问卡片：
   - **保留**：留下带版本后缀的安装包，便于日后回退或手动重装。
   - **永久删除**：调用 `POST /api/env/engine/download/archive-decision {keep:false}`，
     删除压缩包（不进回收站）。

**安全设计**：先解压校验、后删旧版；任何一步失败都不会破坏现有引擎。

### 3.3 生效

引擎替换后点「环境检测 / 刷新版本」确认；有生成任务运行时需重启服务后生效。
