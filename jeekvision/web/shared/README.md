# 共享前端层

`base.css` 全局样式与主题变量；`core/01.js`–`core/33.js` 全站通用状态与交互（按原顺序加载，全局词法作用域共享）；`env_check.js` 环境检测必备/全部双补齐按钮；`dock.js` 悬浮工具条；`meta.js` 版本号单一来源（`JVMeta.setVersion`）；`theme.js` 皮肤注册接口（`JVTheme.registerPalette`）；`templates.js` 版式主模板（`JVTemplates.register/render/sync`）。

`chrome.html` / `shell_open.html` / `shell_close.html` / `stage.html` / `modals.html` / `dock.html` 为跨页片段，由 `core/web_assemble.py` 展开进 `index.html`；改动会影响全部页面，动手前先评估影响面。

共享层是全局依赖，新增页面专属逻辑请放 `../pages/<page>/page.js`。
