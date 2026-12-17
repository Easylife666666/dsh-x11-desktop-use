[English](README.md) | 中文

# X11 桌面操作

**一个用于 X11 桌面自动化的 DSH 插件。** 它给 agent 一组 `x11_*` 工具：用 `ffmpeg -f x11grab` 截屏、用 `xdotool` 发送鼠键输入，并在每次操作后重新截图验证。它只支持 X11。Wayland 请使用配套的 [dsh-wayland-desktop-use](https://github.com/Easylife666666/dsh-wayland-desktop-use) 插件。

- `x11_environment` — 检查 `ffmpeg`/`xdotool`、X11 会话、`DISPLAY`、屏幕尺寸以及已注册的 computer-use provider。
- `x11_screenshot` — 用 `ffmpeg -f x11grab` 截取整屏或屏幕像素区域，并返回图像。
- `x11_preview` — 用局部放大图和红色十字准星预览猜测的屏幕坐标；不移动鼠标、不点击。
- `x11_move`、`x11_click`、`x11_type`、`x11_key`、`x11_scroll` — 通过 `xdotool` 发送鼠标和键盘输入。

对较小的目标，使用带 `region` 的截图，并在点击前用 `x11_preview` 确认猜测坐标。

## 安装

需要 DSH `>=0.2.1-rc.2 <0.3.0`（0.2.x），以及 `PATH` 中的 `ffmpeg`、`xdotool` 和可用的 X11 `DISPLAY`。把下面的 `web` 换成你的 profile 名。

从 GitHub 安装：

```bash
dsh plugin --profile web add github:Easylife666666/dsh-x11-desktop-use
```

固定到当前版本：

```bash
dsh plugin --profile web add github:Easylife666666/dsh-x11-desktop-use#v1.0.0
```

该 bundle 挂载 `@deepseek-ai/dsh-computer-use`，在该服务中注册 `x11-desktop-use` provider，并注册 `x11-desktop-use` 技能；技能描述了“检查 → 截图 → 预览 → 操作 → 验证”的循环、坐标换算、安全规则，以及工具不可用时的 shell 回退方式。

不支持 Wayland，原因是 `xdotool` 只支持 X11；技能会指示 agent 停下来向用户说明，而不是尝试不可靠的输入。

需要 `PATH` 中的 `ffmpeg`、`xdotool` 和可用的 `DISPLAY`。工具通过 Harness attachment 服务返回图像。
