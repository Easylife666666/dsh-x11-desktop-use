---
name: x11-desktop-use
description: 在 Linux X11 桌面上用 ffmpeg 截图、xdotool 控制键鼠，完成任意 GUI 应用的操作（仅限 X11，不绑定具体软件）。优先使用 x11_* 工具；Wayland 需先向用户说明。
whenToUse: 需要观察或操作 Linux X11 图形桌面（截图、点击、输入、快捷键）时加载。
---

# X11 Desktop Use（插件工具 + 命令回退）

X11 桌面操作闭环：**检查环境 → 截图 → 判断 → 预览确认 → 操作 → 再截图验证**。不绑定任何具体应用，以当前屏幕内容为准。

## 第一步：加载后检查组件与环境

优先调用 `x11_environment`。它检查 ffmpeg、xdotool 是否存在、X11 会话类型、`DISPLAY`、屏幕尺寸，以及当前注册的 computer-use provider 名称。也可以手动运行：

```bash
command -v ffmpeg && command -v xdotool
echo "session=${XDG_SESSION_TYPE:-unset} display=${DISPLAY:-unset} wayland=${WAYLAND_DISPLAY:-unset}"
xdotool getdisplaygeometry
```

判定规则：

- `ok: true`（两个命令都存在、`XDG_SESSION_TYPE=x11`、`DISPLAY` 可用、能取到屏幕尺寸）：组件有效，开始操作。
- Wayland（`sessionType=wayland` 或 `WAYLAND_DISPLAY` 非空）：**停止**，向用户说明本方案依赖 `xdotool`，而 `xdotool` 只支持 X11；请用户确认是否切换到 X11/XWayland 或改用其他方案。不要假装能够操作。
- ffmpeg 或 xdotool 缺失：停止并报告缺哪个；不要擅自安装软件（需要先征得用户同意）。
- 没有 `DISPLAY` 或取不到屏幕尺寸：停止并报告实际值，不要盲试。
- `XDG_SESSION_TYPE` 未设置且 `WAYLAND_DISPLAY` 为空、`getdisplaygeometry` 成功：可按 X11 处理。

## 第二步：操作循环

插件工具：

- `x11_screenshot`：截图并返回图像。可传 `region: {x, y, width, height}`（屏幕像素）。结果文字会给出屏幕尺寸、图像尺寸以及图像坐标到屏幕坐标的换算公式。
- `x11_preview`：给定猜测的屏幕坐标 `(x, y)`，返回以该点为中心的局部放大图，并用红色十字准星标出该点；不移动鼠标、不点击。用于在点击前确认坐标。
- `x11_move`：移动指针到屏幕像素 `(x, y)`。
- `x11_click`：在 `(x, y)` 点击；`button` 为 1 左 / 2 中 / 3 右（默认 1），`clicks` 为次数（默认 1）。
- `x11_type`：输入文本（纯 ASCII 最稳；中文等可配合已安装的剪贴板工具或请用户输入）。
- `x11_key`：按键或快捷键，如 `ctrl+l`、`Return`、`Escape`、`Tab`。
- `x11_scroll`：`direction` 为 `up` / `down`，`amount` 为次数。
- `x11_environment`：环境检查与屏幕尺寸（同上）。

步骤：

1. `x11_screenshot`（目标较小时带上 `region`）。
2. 读出目标的**屏幕像素**坐标，确认当前焦点/窗口。
3. 对坐标不确定时，用 `x11_preview` 确认红色十字准星是否落在目标上；不对就调整坐标再预览。
4. 用对应工具执行操作。
5. 再 `x11_screenshot` 验证；不符合就修正，不要连续盲操作。
6. 结束时清理自己创建的临时文件。

## 定位建议

- 对小于约 100px 的目标，先用 `x11_screenshot` 的 `region` 截取目标附近区域，再从放大的图中读坐标；不要只从整屏截图目测。
- 已经猜了一个屏幕坐标时，用 `x11_preview` 验证：它返回带红色十字准星的局部放大图，不移动鼠标、不点击。
- 准星没有落在目标上就调整坐标再预览；确认后再 `x11_click`，点击后重新截图验证。
- 不要用 `x11_move` 把鼠标移过去当准星；`x11_preview` 不移动鼠标，不会触发悬停菜单。

### 命令回退

如果 `x11_*` 工具不在当前工具列表（插件未启用），改用 shell：

```bash
ffmpeg -hide_banner -loglevel error -f x11grab -video_size WxH -i "$DISPLAY" -frames:v 1 -y /tmp/cu-shot.png
xdotool mousemove --sync X Y click 1
xdotool type --delay 50 -- '文本'
xdotool key -- 'ctrl+l'
xdotool click 4
```

截图后还需用 read_image 查看 `/tmp/cu-shot.png`。局部截图可用 `-video_size 800x600 -i "$DISPLAY+100,100"`。

## 规则

- 截图会过期：布局或焦点变化后必须重新截图再取坐标，不能沿用旧截图的坐标。
- 一次判断 → 一次操作 → 一次验证；复杂任务拆成小步。
- 不可逆或有破坏性的操作（删除、覆盖、sudo、安装软件、发送消息、关闭含未保存内容的窗口）先说明并征得用户确认。
- 不要在命令中回显或猜测密码；需要提权时请用户自己输入。
- 不假设具体应用：始终以当前截图中的界面为准。
- 结束时清理自己创建的临时截图（如 `/tmp/cu-*.png`）。
