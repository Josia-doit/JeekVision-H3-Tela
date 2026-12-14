# 更新记录 / Changelog

<div align="center">

[🇨🇳 中文](#chinese) · [🇬🇧 English](#english)

</div>

---

<a id="chinese"></a>

## 🇨🇳 中文

### v0.1.0

首个发布版本。

- 统一工作台：视频生成、图像生成、特殊玩法、资产库、环境管理、模型管理与设置。
- 素材导入与引用：媒体库持久化、重复文件复用、缩略图移除、`@` 引用标签；媒体库图标可拖拽排序，主界面与「全部媒体」面板同步联动。
- 画布与分镜分段：比例/分辨率/时长联动、32 倍数对齐；分镜连拍按镜头独立提示词依次生成、默认承接上一镜；单个镜头内滚动分段，重叠帧在时间轴分层标出。
- 模型与 RefMod：模型扫描与管理、下载与量化压缩、RefMod 构建和引用；默认模型列表标注安装目录并支持一键打开，未改名的模型放入任意子目录均可识别。
- 提示词强化：选择 Ollama 或 llama.cpp 本地接口时自动切换为自定义提供商。
- 环境与监控：引擎独立配置、硬件信息、设备状态监控、版本检查与更新。
- 配套工具：残留进程清理与缓存清理脚本。

---

<a id="english"></a>

## 🇬🇧 English

### v0.1.0

First released version.

- Unified workbench: video generation, image generation, creative modes, asset library, environment management, model management, and settings.
- Media import & references: persistent media library, duplicate-file reuse, thumbnail removal, and `@` reference tags; drag to reorder media icons, kept in sync between the main strip and the "All media" panel.
- Canvas & storyboards/segments: linked aspect ratio / resolution / duration, 32-pixel alignment; storyboard mode renders shot by shot with an independent prompt per shot and continuity carried over by default; rolling segments within a shot, with overlapping frames layered on the timeline.
- Models & RefMod: model scanning and management, download and quantized compression, RefMod construction and reuse; the default model list shows each install directory with a one-click open button, and unrenamed models are detected in any subdirectory.
- Prompt enhancement: selecting the Ollama or llama.cpp local endpoint automatically switches the provider to custom.
- Environment & monitoring: standalone engine configuration, hardware info, device status monitoring, version checks and updates.
- Companion tools: leftover-process cleanup and cache cleanup scripts.
