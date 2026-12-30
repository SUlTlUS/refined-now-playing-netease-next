# Refined Now Playing Next

![GitHub Release](https://img.shields.io/github/v/release/SUlTlUS/refined-now-playing-netease-next)
![NCM Version](https://img.shields.io/badge/NCM-%3E%3D%203.1.11-e60026)
![BetterNCM](https://img.shields.io/badge/BetterNCM-%3E%3D%201.0.0-4c9aff)

为新版网易云音乐（3.x）重新设计的正在播放页面与歌词体验 [BetterNCM](https://github.com/MicroCBer/BetterNCM) 插件，基于 [**Refined Now Playing**](https://github.com/solstice23/refined-now-playing-netease) 维护与适配。

## 效果预览

https://private-user-images.githubusercontent.com/109349443/583420240-2b8182ff-7faa-455d-9466-bd1e295ddb16.mp4

![screenshot1](screenshot1.png)

![screenshot2](screenshot2.png)

## 主要特性

### 视觉与背景
- **多种动态背景**：支持模糊封面、动态渐变、流体背景与纯背景模式，流体背景切歌采用多画布同步交叉淡入淡出，连贯无闪烁。
- **流体节能模式**：提供独立「节能模式」选项，降低渲染与模糊开销；支持静态流体与背景暗度/模糊度调节。
- **统一磨砂玻璃 UI**：设置面板、窗口控制按钮、歌词侧栏按钮、右键菜单、进度条悬停预览、更新日志与向导弹窗统一采用半透明磨砂玻璃材质。
- **平滑布局过渡动画**：所有布局开关切换、全屏与最大化均采用 FLIP 平滑位移与淡出过渡动画。

### 主题与色彩
- **颜色模式**：支持深色、浅色、跟随系统以及**跟随歌曲**（根据封面明暗自动切换深浅主题）。
- **沉浸主题色**：基于 Material You HCT 色板提取封面主色，支持「鲜艳 / 柔和 / 偏色 / 关闭」四种变体，并在浅色模式下保持清晰色相区分。
- **自定义字体**：内置字体选择器，支持多字体回退、预设与实时应用。

### 歌词体验
- **逐字 / 逐行歌词**：支持网易云逐字歌词（YRC）与逐行歌词渲染，内置 **AMLL TTML 开源逐字歌词库**自动回退补全，并提供「优先使用网易云逐行歌词」开关、卡拉 OK 动画、发光/模糊/旋转/错落效果与字号自适应。
- **本地与云盘歌词**：支持读取本地 FLAC / MP3 内嵌歌词与同目录 LRC 文件，并完整适配个人云盘歌词加载与启动恢复。
- **进度条悬停预览**：悬停播放进度条即可预览对应时间点的歌词、翻译与逐字进度。
- **复制模式与署名解析**：支持切换全览复制模式、全选与快捷复制提示；自动提取并清洗作词/作曲/编曲等 JSON 署名信息。

### 布局与演示模式
- **高度可定制布局**：支持封面居中/对齐、矩形/圆形封面、隐藏歌曲别名/译名（或别名优先/译名优先/同时显示）、隐藏控件以及歌词居中。
- **演示模式**：位于「外观」分组，开启后隐藏设置入口、歌词栏右侧按钮与多余控件，点击右上角关闭或按 `Esc` 即可自动退出。
- **顶栏窗口控制**：集成设置、最小化、最大化/还原、全屏与关闭播放页按钮，无缝全屏且不改变主页背景。

### 交互与适配
- **完整状态同步**：接入网易云 3.1.46 Redux，实现播放进度、音量与音质标识的实时双向同步。
- **便捷信息交互**：歌手名优先按 ID 跳转主页，多歌手自动分隔；点击歌曲 ID 直接复制不跳转；识别到原生评论按钮时显示评论入口。
- **Windows 触屏适配**：触屏唤出顶栏与底部退出按钮，增大触控目标并防止误隐藏。
- **低后台占用**：播放页关闭或窗口隐藏后自动暂停流体背景、封面处理与布局更新。

## 快捷键

| 按键 | 功能 |
| --- | --- |
| `Space` | 播放 / 暂停 |
| `←` / `→` | 快退 / 快进 5 秒 |
| `Shift + ←` / `Shift + →` | 上一首 / 下一首 |
| `↑` / `↓` | 音量降低 / 提高 5% |
| `M` | 静音 / 取消静音 |
| `L` | 喜欢 / 取消喜欢 |
| `F` | 切换全屏 |
| `Esc` | 退出演示模式 |

> 在「演示模式」或开启「隐藏播放控件」时，触发快捷键会显示毛玻璃 OSD 轻提示。

## 安装与要求

### 运行要求
- **网易云音乐**：`> 3.1.11`（仅支持 3.x，已移除 2.x 兼容代码）
- **BetterNCM**：`>= 1.0.0`
- **不兼容插件**：`Apple-Musiclike-lyrics`

### 方式一：BetterNCM 插件商店（推荐）
1. 安装并启用 [BetterNCM](https://github.com/MicroCBer/BetterNCM)。
2. 打开插件商店，搜索 **RefinedNowPlayingNext** 并安装。

### 方式二：手动安装
1. 前往 [GitHub Releases](https://github.com/SUlTlUS/refined-now-playing-netease-next/releases) 下载最新版本的 `RefinedNowPlayingNext-*.plugin`。
2. 将 `.plugin` 文件放入 BetterNCM 的 `plugins` 目录。
3. 重启网易云音乐即可生效。

## 本地开发与构建

```powershell
# 安装依赖
npm install

# 运行回归测试
npm test

# 运行本地与云盘歌词测试
npm run test:local-lyrics

# 生产构建（输出至 dist/）
npm run build

# 监听模式构建
npm run watch
```

## 致谢与协议

本项目在开发与维护过程中参考或使用了以下优秀开源项目：
- [Refined Now Playing](https://github.com/solstice23/refined-now-playing-netease)（原作者 solstice23）
- [BetterNCM](https://github.com/MicroCBer/BetterNCM)
- [amll-dev/applemusic-like-lyrics](https://github.com/amll-dev/applemusic-like-lyrics)
- [material-color-utilities](https://github.com/material-foundation/material-color-utilities)

本项目基于 [LICENSE](LICENSE) 开源许可协议发布。
