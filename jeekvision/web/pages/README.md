# 页面目录

每页一个子目录，固定 `fragment.html`（页面 DOM）+ `page.js`（该页逻辑）；共享片段与脚本放 `../shared/`，公共弹窗统一 `#jvDialogModal`。

页面间状态解耦：改某页只动该页目录，共享元素（如全局侧栏）改动前先评估影响面。所有静态文案用 `data-i18n-key`、动态文案用 `I18n.t()`，双语同键补齐。

`index.html` 通过 `<!-- @include:pages/<page>/fragment.html -->` 由 `core/web_assemble.py` 服务端展开，CSS/JS 按顺序外链。
