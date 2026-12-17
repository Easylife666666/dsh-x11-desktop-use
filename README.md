English | [中文](README.zh.md)

# X11 Desktop Use

**A DSH plugin for X11 desktop automation.** It gives an agent a set of `x11_*` tools: capture the screen with `ffmpeg -f x11grab`, send mouse and keyboard input with `xdotool`, and verify each action with a fresh screenshot. It is deliberately X11-only. For Wayland, use the companion [dsh-wayland-desktop-use](https://github.com/Easylife666666/dsh-wayland-desktop-use) plugin.

- `x11_environment` — checks `ffmpeg`/`xdotool`, the X11 session, `DISPLAY`, screen size, and the registered computer-use provider.
- `x11_screenshot` — captures the screen or a screen-pixel region with `ffmpeg -f x11grab` and returns the image.
- `x11_preview` — previews a guessed screen coordinate with a zoomed crop and a red crosshair, without moving the pointer or clicking.
- `x11_move`, `x11_click`, `x11_type`, `x11_key`, `x11_scroll` — emit mouse and keyboard input through `xdotool`.

For small targets, use a `region` screenshot and confirm guessed coordinates with `x11_preview` before clicking.

## Install

Requires DSH `>=0.2.1-rc.2 <0.3.0` (0.2.x), plus `ffmpeg` and `xdotool` on `PATH` and a working X11 `DISPLAY`. Replace `web` with your profile name.

From GitHub:

```bash
dsh plugin --profile web add github:Easylife666666/dsh-x11-desktop-use
```

To pin the current release:

```bash
dsh plugin --profile web add github:Easylife666666/dsh-x11-desktop-use#v1.0.0
```

The bundle mounts `@deepseek-ai/dsh-computer-use`, registers the `x11-desktop-use` provider in that service, and registers an `x11-desktop-use` skill that describes the check → screenshot → preview → act → verify loop, the coordinate mapping, safety rules, and a shell fallback for when the tools are unavailable.

Wayland is unsupported because `xdotool` only supports X11. The skill instructs the agent to stop and explain this to the user instead of attempting unreliable input.

Requires `ffmpeg` and `xdotool` on `PATH` and a working `DISPLAY`. The tools return images through the Harness attachment service.
