# B站 Mac 触控板极简手势控制（含 UP主倍速记忆）

[![Greasy Fork Version](https://img.shields.io/greasyfork/v/611492?style=flat-square&logo=greasyfork&logoColor=white&label=Greasy%20Fork&color=00AEEC)](https://greasyfork.org/zh-CN/scripts/611492-b%E7%AB%99-mac-%E8%A7%A6%E6%8E%A7%E6%9D%BF%E6%9E%81%E7%AE%80%E6%89%8B%E5%8A%BF%E6%8E%A7%E5%88%B6-%E5%80%8D%E9%80%9F-%E9%9F%B3%E9%87%8F-%E8%BF%9B%E5%BA%A6-up%E4%B8%BB%E5%80%8D%E9%80%9F%E8%AE%B0%E5%BF%86)
[![Greasy Fork Installs](https://img.shields.io/greasyfork/dt/611492?style=flat-square&label=Installs&color=670000)](https://greasyfork.org/zh-CN/scripts/611492-b%E7%AB%99-mac-%E8%A7%A6%E6%8E%A7%E6%9D%BF%E6%9E%81%E7%AE%80%E6%89%8B%E5%8A%BF%E6%8E%A7%E5%88%B6-%E5%80%8D%E9%80%9F-%E9%9F%B3%E9%87%8F-%E8%BF%9B%E5%BA%A6-up%E4%B8%BB%E5%80%8D%E9%80%9F%E8%AE%B0%E5%BF%86)
![Platform](https://img.shields.io/badge/macOS-Trackpad-000000?style=flat-square&logo=apple&logoColor=white)
![Target](https://img.shields.io/badge/Bilibili-Video%20%2F%20List%20%2F%20Bangumi-FB7299?style=flat-square&logo=bilibili&logoColor=white)
[![License](https://img.shields.io/badge/license-MIT-22C55E?style=flat-square)](./LICENSE)

专为 macOS 触控板打造的哔哩哔哩（Bilibili）播放器油猴脚本：单手双指即可完成进度、倍速与音量调节，按 UP主 UID 自动记忆专属倍速，内置轻量可视化设置面板，平时画面零额外常驻遮挡。

---

## 运行效果

### 手势分区总览

![手势分区总览](./screenshots/gesture-overview.jpg)

### 运行时实拍

| 左半屏竖滑 · 调节倍速（底部按钮实时同步） | 右半屏竖滑 · 精准调节音量（1:1 原生提示框） |
| :---: | :---: |
| ![调节倍速运行时截图](./screenshots/hud-speed.jpg) | ![调节音量运行时截图](./screenshots/hud-volume.jpg) |

| 全画面横滑 · 精准调节视频进度 | 油猴菜单入口 · 内置轻量设置面板 |
| :---: | :---: |
| ![调节视频进度运行时截图](./screenshots/hud-seek.jpg) | ![设置面板运行时截图](./screenshots/settings-panel.jpg) |

---

## 手势一览

默认已按 **macOS 系统默认（开启「自然滚动」）** 校准。只要光标位于视频画面内即可生效（普通小窗、宽屏、网页全屏、系统全屏均支持；想滚动网页看评论时将光标移出视频区域即可）：

| 区域与手势 | 功能 | 默认细节 |
| :--- | :--- | :--- |
| **全画面 · 双指左右横滑** | 调节进度 | 右滑快进、左滑快退（默认约 `8px = 1秒`，自动屏蔽浏览器双指横滑后退/前进网页） |
| **左半屏 · 双指上下竖滑** | 调节倍速 | 上推加速、下拉减速（默认 `0.5x ~ 4.0x`，步进 `0.1x`，自动按 UP主记忆） |
| **右半屏 · 双指上下竖滑** | 调节音量 | 上推增音、下拉减音（范围 `0% ~ 100%`，步进 `1%`，支持平滑静音/解除静音） |
| **单击底部原生「倍速」按钮** | 一键恢复 `1.0x` | 恢复原速并自动清除当前 UP主的倍速记录 |

> 提示：左右半屏功能、自然滚动方向、倍速步进/上限与各项灵敏度均可在内置设置面板中随时自定义，修改即时生效。

---

## 核心特性

- **1:1 复刻 B站原生提示 UI**：完整对齐 B站播放器正中央原生提示框（`.bpx-player-volume-hint`）——扁平黑底、`4px` 小圆角、纯白 SVG 图标与极简数值，运行时自动读取页面计算样式，平时画面零额外控件干扰。
- **按 UP主（UID）自动本地记忆倍速**：
  - 无论是触控板手势调速还是点击原生倍速菜单，均以 UP主 `mid` 为主键本地保存（番剧页自动按剧集系列 `season_id` 兜底记忆）。
  - 切换到未记录过的 UP主自动恢复 `1.0x`，再次观看该 UP主视频时自动套用专属倍速。
  - 深度适配右侧推荐无刷新连点、稍后再看与收藏夹跨 UP主连播；首屏零网络请求，SPA 切视频时自动核验新视频真实 UP主，杜绝读到旧页面 DOM 残留。
- **Mac 触控板手感深度调校**：
  - **起手轴向锁定**：内置 `4px` 起手死区与水平/垂直轴向锁定，横滑调进度时斜滑不会误触音量或倍速。
  - **惯性尾巴过滤**：识别 macOS 触控板高速划动松手后的指数衰减惯性（Momentum Phase），指停即停不飞车，同时保证匀速微调与随时反向拨动零延迟。
  - **边界防误触**：放行双指缩放（`ctrlKey`）及 `Command` 组合操作；不干扰底部控制栏、弹幕输入框、右键菜单和弹窗；滚评论时右下角迷你小窗弹出撞到静止光标会自动短时放行。
- **极简菜单 + 内置设置面板**：油猴扩展菜单仅保留唯一的 `⚙️ 参数与手势设置`，点击后在当前页面弹出 B站浅色卡片风设置窗，支持全部常用参数自定义与 UP主记忆明细管理。
- **播放器与快捷键全兼容**：同时支持 `<video>` 与 `<bwp-video>` 内核；切分 P、切清晰度不丢倍速；兼容 B站原生长按 `→` 方向键临时三倍速（松开自动回到你的设定倍速）；按键盘 `↑`/`↓` 调音量时自动让位给原生提示避免双框重叠。

---

## 安装方法

### 1. 安装用户脚本管理器

- **Chrome / Edge / Arc / Brave / Firefox**：安装 **[Tampermonkey（篡改猴）](https://www.tampermonkey.net/)** 或 **[Violentmonkey（暴力猴）](https://violentmonkey.github.io/)**
- **Safari**：安装 **Userscripts** 或 **Stay**

### 2. 安装本脚本（任选其一）

- **Greasy Fork 一键安装（推荐，支持自动更新）**：**[前往 Greasy Fork 脚本页安装](https://greasyfork.org/zh-CN/scripts/611492-b%E7%AB%99-mac-%E8%A7%A6%E6%8E%A7%E6%9D%BF%E6%9E%81%E7%AE%80%E6%89%8B%E5%8A%BF%E6%8E%A7%E5%88%B6-%E5%80%8D%E9%80%9F-%E9%9F%B3%E9%87%8F-%E8%BF%9B%E5%BA%A6-up%E4%B8%BB%E5%80%8D%E9%80%9F%E8%AE%B0%E5%BF%86)**
- **GitHub 直装**：**[点击从 GitHub Raw 安装 bili-mac-trackpad.user.js](https://raw.githubusercontent.com/HJinTao/bilibili-mac-trackpad/main/bili-mac-trackpad.user.js)**
- **本地手动导入**：打开脚本管理器 → 新建脚本，将 [bili-mac-trackpad.user.js](./bili-mac-trackpad.user.js) 的全部内容粘贴保存（或直接拖入浏览器窗口安装）

安装完成后，打开或刷新任意 B站视频页即可使用。

---

## 参数与设置面板

在 B站视频页点击浏览器工具栏的油猴图标 → **`⚙️ 参数与手势设置`**，即可打开页面内设置弹窗（所有修改即时生效，无需刷新页面，按 `Esc` 或点击外部遮罩关闭）：

- **手势与参数**
  - **滚动方向与分区**：一键切换「自然滚动适配（开启/关闭）」、单独反转上下或左右轴、互换左右半屏功能（左倍速/右音量 ↔ 左音量/右倍速）。
  - **倍速与记忆**：调节步进（`0.1x` / `0.25x`）、最高倍速上限（`2.0x` / `3.0x` / `4.0x`）、按 UP主自动记忆倍速总开关。
  - **手势灵敏度**：进度横滑、倍速竖滑、音量竖滑三组独立滑块（`0.5x ~ 2.0x`）。
  - **功能开关**：独立启停横滑调进度、竖滑调倍速、竖滑调音量与惯性尾巴过滤，并支持一键恢复默认。
- **UP主记忆**
  - 展示所有已记忆的 UP主名称（可点击直达主页）与专属倍速，标注当前视频 UP主。
  - 支持单条移除与防误触二次确认一键清空。

---

## 支持页面

- 普通视频页：`https://www.bilibili.com/video/*`
- 稍后再看 / 收藏夹播放列表：`https://www.bilibili.com/list/*`
- 番剧 / 影视播放页：`https://www.bilibili.com/bangumi/play/*`
- 活动专题视频页：`https://www.bilibili.com/festival/*`

---

## 常见问题（FAQ）

**Q：滑动方向和我习惯的正好相反怎么办？**  
脚本默认适配 macOS 系统默认的「开启自然滚动」。如果你在系统设置中关闭了自然滚动，点击油猴图标 → `⚙️ 参数与手势设置` → 在「自然滚动适配」中一键切为 **关闭** 即可；也可以单独反转上下或左右方向，修改即时生效。

**Q：光标放在视频上无法上下滚动页面看评论怎么办？**  
这是刻意设计，用于避免普通小窗模式下在画面内调音量或倍速时页面跟着滚动。看评论时只需将光标移出视频画面区域（如标题栏、右侧推荐栏或评论区）即可正常滚动网页。

**Q：会和 B站原生长按 `→` 临时三倍速、键盘 `↑`/`↓` 调音量冲突吗？**  
不会。长按 `→` 期间脚本自动让行，松开后自动还原到你设定的倍速；按键盘 `↑`/`↓` 时会立即隐藏脚本中央提示框，避免与原生音量提示框重叠。

**Q：脚本会上传我的观看记录或 UP主倍速数据吗？**  
不会。所有参数与 UP主倍速记录均仅存储在浏览器本地（`GM_setValue` / `localStorage`）。在站内无刷新切视频时，脚本仅向 B站官方同源接口 `api.bilibili.com/x/web-interface/view` 查询当前视频的 UP主信息，无任何第三方网络请求。

---

## 反馈与开源协议

如有功能建议或遇到页面适配问题，欢迎提交 [GitHub Issues](https://github.com/HJinTao/bilibili-mac-trackpad/issues) 或在 [Greasy Fork 反馈区](https://greasyfork.org/zh-CN/scripts/611492-b%E7%AB%99-mac-%E8%A7%A6%E6%8E%A7%E6%9D%BF%E6%9E%81%E7%AE%80%E6%89%8B%E5%8A%BF%E6%8E%A7%E5%88%B6-%E5%80%8D%E9%80%9F-%E9%9F%B3%E9%87%8F-%E8%BF%9B%E5%BA%A6-up%E4%B8%BB%E5%80%8D%E9%80%9F%E8%AE%B0%E5%BF%86/feedback) 留言。本项目基于 [MIT License](./LICENSE) 开源。
