import { execFile } from 'node:child_process'
import { accessSync, constants, readFileSync } from 'node:fs'
import path from 'node:path'

export const name = 'x11-desktop-use'
export const inject = ['tools', 'attachments', 'computerUse']

// ---------------------------------------------------------------------------
// Skill data
// ---------------------------------------------------------------------------

function loadSkill() {
  const raw = readFileSync(new URL('./skill/SKILL.md', import.meta.url), 'utf8')
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw)
  const meta = {}
  if (match !== null) {
    for (const line of match[1].split(/\r?\n/)) {
      const index = line.indexOf(':')
      if (index > 0) meta[line.slice(0, index).trim()] = line.slice(index + 1).trim()
    }
  }
  return {
    name: meta.name ?? 'x11-desktop-use',
    description: meta.description ?? 'X11 desktop automation with ffmpeg and xdotool.',
    whenToUse: meta.whenToUse ?? 'When a GUI desktop task needs screenshots or mouse and keyboard input.',
    content: match === null ? raw : raw.slice(match[0].length),
  }
}

// ---------------------------------------------------------------------------
// Process helpers
// ---------------------------------------------------------------------------

function findExecutable(bin) {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  for (const dir of dirs) {
    const candidate = path.join(dir, bin)
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      // Keep searching the remaining PATH entries.
    }
  }
  return ''
}

function requireExecutable(bin) {
  const found = findExecutable(bin)
  if (found === '') throw new Error(`${bin} was not found on PATH; install it or use the skill's environment check`)
  return found
}

function getDisplay() {
  const display = process.env.DISPLAY ?? ''
  if (display === '') throw new Error('DISPLAY is not set for the Harness process; an X11 display is required')
  return display
}

/**
 * Run one executable without a shell and return its stdout. Binary output is
 * returned as a Buffer; text output as a string.
 */
function runFile(bin, args, { signal, timeoutMs = 20000, binary = false } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('operation cancelled'))
      return
    }
    const child = execFile(bin, args, {
      encoding: binary ? 'buffer' : 'utf8',
      env: { ...process.env, DISPLAY: getDisplay() },
      maxBuffer: 64 * 1024 * 1024,
      timeout: timeoutMs,
    }, (error, stdout, stderr) => {
      signal?.removeEventListener('abort', onAbort)
      if (error !== null) {
        const detail = binary
          ? Buffer.from(stderr ?? []).toString('utf8').trim()
          : String(stderr ?? '').trim()
        const reason = error.killed === true && error.signal != null
          ? `timed out or killed (${error.signal})`
          : (detail || error.message)
        reject(new Error(`${path.basename(bin)} failed: ${reason}`))
        return
      }
      resolve({ stdout, stderr })
    })
    const onAbort = () => { child.kill('SIGKILL') }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function getGeometry(signal) {
  const xdotool = requireExecutable('xdotool')
  const { stdout } = await runFile(xdotool, ['getdisplaygeometry'], { signal })
  const match = /^(\d+)\s+(\d+)/.exec(String(stdout).trim())
  if (match === null) throw new Error(`could not parse xdotool getdisplaygeometry output: ${String(stdout).trim()}`)
  return { width: Number(match[1]), height: Number(match[2]) }
}

async function environmentInfo(signal) {
  const ffmpeg = findExecutable('ffmpeg')
  const xdotool = findExecutable('xdotool')
  const sessionType = process.env.XDG_SESSION_TYPE ?? ''
  const waylandDisplay = process.env.WAYLAND_DISPLAY ?? ''
  const display = process.env.DISPLAY ?? ''
  let width = 0
  let height = 0
  let error = ''
  if (display === '') {
    error = 'DISPLAY is not set'
  } else if (xdotool === '') {
    error = 'xdotool not found on PATH'
  } else {
    try {
      const geometry = await getGeometry(signal)
      width = geometry.width
      height = geometry.height
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause)
    }
  }
  const x11 = waylandDisplay === ''
    && (sessionType === '' || sessionType === 'x11')
    && width > 0
    && height > 0
  return {
    ok: ffmpeg !== '' && xdotool !== '' && x11,
    ffmpeg,
    xdotool,
    sessionType,
    waylandDisplay,
    display,
    width,
    height,
    error,
  }
}

function integerArg(value, field) {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new Error(`${field} must be an integer`)
  return value
}

// ---------------------------------------------------------------------------
// Image helpers
// ---------------------------------------------------------------------------

const IMAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['attachmentId', 'mediaType', 'bytes', 'width', 'height'],
  properties: {
    attachmentId: { type: 'string' },
    mediaType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
    bytes: { type: 'integer' },
    width: { type: 'integer' },
    height: { type: 'integer' },
    name: { type: 'string' },
    originalDimensions: {
      type: 'object',
      additionalProperties: false,
      required: ['width', 'height'],
      properties: {
        width: { type: 'integer' },
        height: { type: 'integer' },
      },
    },
  },
}

const RECT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['x', 'y', 'width', 'height'],
  properties: {
    x: { type: 'integer' },
    y: { type: 'integer' },
    width: { type: 'integer' },
    height: { type: 'integer' },
  },
}

function imageMeta(ref) {
  return {
    attachmentId: ref.attachmentId,
    mediaType: ref.mediaType,
    bytes: ref.bytes,
    width: ref.width,
    height: ref.height,
    ...(ref.name === undefined ? {} : { name: ref.name }),
    ...(ref.originalDimensions === undefined ? {} : { originalDimensions: { ...ref.originalDimensions } }),
  }
}

function imageBlock(image) {
  return {
    type: 'image',
    attachment: {
      attachmentId: image.attachmentId,
      mediaType: image.mediaType,
      bytes: image.bytes,
      width: image.width,
      height: image.height,
      ...(image.name === undefined ? {} : { name: image.name }),
      ...(image.originalDimensions === undefined ? {} : { originalDimensions: { ...image.originalDimensions } }),
    },
  }
}

function textBlock(text) {
  return { type: 'text', text }
}

function formatScreenshot(value) {
  const { image, region, screenWidth, screenHeight } = value
  const areaWidth = region === undefined ? screenWidth : region.width
  const areaHeight = region === undefined ? screenHeight : region.height
  const offsetX = region === undefined ? 0 : region.x
  const offsetY = region === undefined ? 0 : region.y
  const scaleX = areaWidth / image.width
  const scaleY = areaHeight / image.height

  const lines = [
    `X11 screenshot. Screen: ${screenWidth}x${screenHeight} px.`,
    region === undefined
      ? 'Region: full screen.'
      : `Region: x=${region.x}, y=${region.y}, ${region.width}x${region.height} px.`,
    `Attached image: ${image.width}x${image.height} px.`,
  ]
  if (Math.abs(scaleX - 1) > 0.001 || Math.abs(scaleY - 1) > 0.001) {
    lines.push(
      `Image-to-screen mapping: screenX = ${offsetX} + imageX * ${scaleX.toFixed(4)}, screenY = ${offsetY} + imageY * ${scaleY.toFixed(4)}.`,
    )
  } else {
    lines.push(`Image-to-screen mapping: screenX = ${offsetX} + imageX, screenY = ${offsetY} + imageY.`)
  }
  lines.push('Pass screen pixel coordinates to x11_click and x11_move.')
  return lines.join('\n')
}

function formatPreview(value) {
  const { image, region, target, screenWidth, screenHeight } = value
  const scaleX = region.width / image.width
  const scaleY = region.height / image.height
  const lines = [
    `X11 preview. Screen: ${screenWidth}x${screenHeight} px.`,
    `Crop region: x=${region.x}, y=${region.y}, ${region.width}x${region.height} px.`,
    `Target: screen pixel (${target.x}, ${target.y}), marked with a red crosshair. Attached image: ${image.width}x${image.height} px.`,
  ]
  if (Math.abs(scaleX - 1) > 0.001 || Math.abs(scaleY - 1) > 0.001) {
    lines.push(
      `Image-to-screen mapping: screenX = ${region.x} + imageX * ${scaleX.toFixed(4)}, screenY = ${region.y} + imageY * ${scaleY.toFixed(4)}.`,
    )
  } else {
    lines.push(`Image-to-screen mapping: screenX = ${region.x} + imageX, screenY = ${region.y} + imageY.`)
  }
  lines.push('The pointer was not moved and nothing was clicked. Confirm the crosshair is on the target, then call x11_click with the screen pixel coordinates.')
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export function apply(ctx) {
  ctx.computerUse.register('x11-desktop-use')

  ctx.tools.register({
    name: 'x11_environment',
    description: 'Check whether this X11 desktop can be operated: ffmpeg and xdotool on PATH, X11 session type, DISPLAY, screen size, and the registered computer-use provider. Call this first; a Wayland session is unsupported.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'ffmpeg', 'xdotool', 'sessionType', 'waylandDisplay', 'display', 'width', 'height', 'error', 'provider'],
        properties: {
          ok: { type: 'boolean' },
          ffmpeg: { type: 'string' },
          xdotool: { type: 'string' },
          sessionType: { type: 'string' },
          waylandDisplay: { type: 'string' },
          display: { type: 'string' },
          width: { type: 'integer' },
          height: { type: 'integer' },
          error: { type: 'string' },
          provider: { type: 'string' },
        },
      },
      render: (_args, value) => [textBlock(JSON.stringify(value, null, 2))],
    },
    isConcurrencySafe: () => true,
    async execute(_args, exec) {
      return { ...(await environmentInfo(exec.signal)), provider: ctx.computerUse.providerName }
    },
  })

  ctx.tools.register({
    name: 'x11_screenshot',
    description: 'Capture the X11 desktop, or an optional screen-pixel region, with ffmpeg and return the image. The result states the screen size, the image size, and the image-to-screen coordinate mapping.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        region: {
          ...RECT_SCHEMA,
          description: 'Optional region in screen pixels. Omit to capture the full screen.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['screenWidth', 'screenHeight', 'image'],
        properties: {
          screenWidth: { type: 'integer' },
          screenHeight: { type: 'integer' },
          region: RECT_SCHEMA,
          image: IMAGE_SCHEMA,
        },
      },
      render: (_args, value) => [textBlock(formatScreenshot(value)), imageBlock(value.image)],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const ffmpeg = requireExecutable('ffmpeg')
      const screen = await getGeometry(exec.signal)
      let area = { x: 0, y: 0, width: screen.width, height: screen.height }
      if (args.region !== undefined) {
        const { x, y, width, height } = args.region
        area = {
          x: integerArg(x, 'region.x'),
          y: integerArg(y, 'region.y'),
          width: integerArg(width, 'region.width'),
          height: integerArg(height, 'region.height'),
        }
        if (area.width <= 0 || area.height <= 0) throw new Error('region.width and region.height must be positive')
        if (area.x < 0 || area.y < 0 || area.x + area.width > screen.width || area.y + area.height > screen.height) {
          throw new Error(`region must stay inside the ${screen.width}x${screen.height} screen`)
        }
      }

      const display = getDisplay()
      const input = args.region === undefined ? display : `${display}+${area.x},${area.y}`
      const { stdout } = await runFile(ffmpeg, [
        '-hide_banner',
        '-loglevel', 'error',
        '-f', 'x11grab',
        '-video_size', `${area.width}x${area.height}`,
        '-i', input,
        '-frames:v', '1',
        '-f', 'image2pipe',
        '-vcodec', 'png',
        'pipe:1',
      ], { signal: exec.signal, binary: true })
      if (stdout.length === 0) throw new Error('ffmpeg produced no screenshot data')

      const attachments = ctx.get('attachments')
      if (attachments === undefined) throw new Error('the attachment service is not available; cannot return the screenshot')
      const ref = await attachments.saveImage({
        data: stdout,
        mediaType: 'image/png',
        name: 'screenshot.png',
      })
      return {
        screenWidth: screen.width,
        screenHeight: screen.height,
        ...(args.region === undefined ? {} : { region: area }),
        image: imageMeta(ref),
      }
    },
  })

  ctx.tools.register({
    name: 'x11_move',
    description: 'Move the X11 pointer to a screen pixel coordinate.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['x', 'y'],
      properties: {
        x: { type: 'integer', description: 'Screen pixel X.' },
        y: { type: 'integer', description: 'Screen pixel Y.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['x', 'y'],
        properties: { x: { type: 'integer' }, y: { type: 'integer' } },
      },
      render: (_args, value) => [textBlock(`Moved the pointer to screen pixel (${value.x}, ${value.y}).`)],
    },
    async execute(args, exec) {
      const x = integerArg(args.x, 'x')
      const y = integerArg(args.y, 'y')
      const xdotool = requireExecutable('xdotool')
      await runFile(xdotool, ['mousemove', '--sync', String(x), String(y)], { signal: exec.signal })
      return { x, y }
    },
  })

  ctx.tools.register({
    name: 'x11_click',
    description: 'Move the X11 pointer to a screen pixel coordinate and click. button 1 is left (default), 2 middle, 3 right; clicks defaults to 1.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['x', 'y'],
      properties: {
        x: { type: 'integer', description: 'Screen pixel X.' },
        y: { type: 'integer', description: 'Screen pixel Y.' },
        button: { type: 'integer', enum: [1, 2, 3], default: 1, description: '1 left, 2 middle, 3 right.' },
        clicks: { type: 'integer', default: 1, description: 'Number of clicks.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['x', 'y', 'button', 'clicks'],
        properties: {
          x: { type: 'integer' },
          y: { type: 'integer' },
          button: { type: 'integer' },
          clicks: { type: 'integer' },
        },
      },
      render: (_args, value) => [textBlock(`Clicked screen pixel (${value.x}, ${value.y}) with button ${value.button}, ${value.clicks} time(s).`)],
    },
    async execute(args, exec) {
      const x = integerArg(args.x, 'x')
      const y = integerArg(args.y, 'y')
      const button = args.button === undefined ? 1 : integerArg(args.button, 'button')
      const clicks = args.clicks === undefined ? 1 : integerArg(args.clicks, 'clicks')
      if (button < 1 || button > 3) throw new Error('button must be 1, 2, or 3')
      if (clicks < 1 || clicks > 20) throw new Error('clicks must be between 1 and 20')
      const xdotool = requireExecutable('xdotool')
      await runFile(xdotool, [
        'mousemove', '--sync', String(x), String(y),
        'click', '--repeat', String(clicks), '--delay', '80', String(button),
      ], { signal: exec.signal })
      return { x, y, button, clicks }
    },
  })

  ctx.tools.register({
    name: 'x11_type',
    description: 'Type text into the focused X11 window through xdotool. Plain ASCII is the most reliable; non-ASCII text may depend on the keyboard map.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'Text to type.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['textLength'],
        properties: { textLength: { type: 'integer' } },
      },
      render: (_args, value) => [textBlock(`Typed ${value.textLength} character(s).`)],
    },
    async execute(args, exec) {
      if (typeof args.text !== 'string') throw new Error('text must be a string')
      const xdotool = requireExecutable('xdotool')
      await runFile(xdotool, ['type', '--delay', '40', '--', args.text], { signal: exec.signal })
      return { textLength: args.text.length }
    },
  })

  ctx.tools.register({
    name: 'x11_key',
    description: 'Send one key or key combination to the focused X11 window, for example ctrl+l, Return, Escape, or Tab.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['key'],
      properties: {
        key: { type: 'string', description: 'Key sequence in xdotool syntax, such as ctrl+l or Return.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['key'],
        properties: { key: { type: 'string' } },
      },
      render: (_args, value) => [textBlock(`Pressed ${value.key}.`)],
    },
    async execute(args, exec) {
      if (typeof args.key !== 'string' || args.key.length === 0) throw new Error('key must be a non-empty string')
      const xdotool = requireExecutable('xdotool')
      await runFile(xdotool, ['key', '--', args.key], { signal: exec.signal })
      return { key: args.key }
    },
  })

  ctx.tools.register({
    name: 'x11_scroll',
    description: 'Scroll the X11 desktop at the current pointer position. direction is up or down; amount is the number of wheel steps.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['direction'],
      properties: {
        direction: { type: 'string', enum: ['up', 'down'], description: 'Wheel direction.' },
        amount: { type: 'integer', default: 1, description: 'Number of wheel steps.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['direction', 'amount'],
        properties: {
          direction: { type: 'string', enum: ['up', 'down'] },
          amount: { type: 'integer' },
        },
      },
      render: (_args, value) => [textBlock(`Scrolled ${value.direction} by ${value.amount} step(s).`)],
    },
    async execute(args, exec) {
      const direction = args.direction
      if (direction !== 'up' && direction !== 'down') throw new Error('direction must be "up" or "down"')
      const amount = args.amount === undefined ? 1 : integerArg(args.amount, 'amount')
      if (amount < 1 || amount > 50) throw new Error('amount must be between 1 and 50')
      const xdotool = requireExecutable('xdotool')
      await runFile(xdotool, [
        'click', '--repeat', String(amount), '--delay', '50', direction === 'up' ? '4' : '5',
      ], { signal: exec.signal })
      return { direction, amount }
    },
  })

  ctx.tools.register({
    name: 'x11_preview',
    description: 'Preview a guessed screen coordinate without moving the pointer or clicking: capture a zoomed crop centered on (x, y) and draw a red crosshair at that point. Use it to confirm a target coordinate before x11_click.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['x', 'y'],
      properties: {
        x: { type: 'integer', description: 'Guessed screen pixel X.' },
        y: { type: 'integer', description: 'Guessed screen pixel Y.' },
        size: { type: 'integer', default: 240, description: 'Optional square crop size in screen pixels, 64 to 1024 (default 240).' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['screenWidth', 'screenHeight', 'region', 'target', 'image'],
        properties: {
          screenWidth: { type: 'integer' },
          screenHeight: { type: 'integer' },
          region: RECT_SCHEMA,
          target: {
            type: 'object',
            additionalProperties: false,
            required: ['x', 'y'],
            properties: { x: { type: 'integer' }, y: { type: 'integer' } },
          },
          image: IMAGE_SCHEMA,
        },
      },
      render: (_args, value) => [textBlock(formatPreview(value)), imageBlock(value.image)],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const ffmpeg = requireExecutable('ffmpeg')
      const screen = await getGeometry(exec.signal)
      const targetX = integerArg(args.x, 'x')
      const targetY = integerArg(args.y, 'y')
      if (targetX < 0 || targetY < 0 || targetX >= screen.width || targetY >= screen.height) {
        throw new Error(`target (${targetX}, ${targetY}) is outside the ${screen.width}x${screen.height} screen`)
      }
      const size = args.size === undefined ? 240 : integerArg(args.size, 'size')
      if (size < 64 || size > 1024) throw new Error('size must be between 64 and 1024')

      const cropWidth = Math.min(size, screen.width)
      const cropHeight = Math.min(size, screen.height)
      const cropX = Math.min(Math.max(0, targetX - Math.floor(cropWidth / 2)), screen.width - cropWidth)
      const cropY = Math.min(Math.max(0, targetY - Math.floor(cropHeight / 2)), screen.height - cropHeight)
      const relX = targetX - cropX
      const relY = targetY - cropY
      const arm = 16
      const thickness = 2
      const horizontalX = Math.max(0, relX - arm)
      const horizontalY = Math.max(0, relY - 1)
      const horizontalW = Math.max(1, Math.min(cropWidth - horizontalX, arm * 2 + 1))
      const horizontalH = Math.max(1, Math.min(thickness, cropHeight - horizontalY))
      const verticalX = Math.max(0, relX - 1)
      const verticalY = Math.max(0, relY - arm)
      const verticalW = Math.max(1, Math.min(thickness, cropWidth - verticalX))
      const verticalH = Math.max(1, Math.min(cropHeight - verticalY, arm * 2 + 1))
      const crosshair = [
        `drawbox=x=${horizontalX}:y=${horizontalY}:w=${horizontalW}:h=${horizontalH}:color=red@1:t=fill`,
        `drawbox=x=${verticalX}:y=${verticalY}:w=${verticalW}:h=${verticalH}:color=red@1:t=fill`,
      ].join(',')

      const display = getDisplay()
      const input = `${display}+${cropX},${cropY}`
      const { stdout } = await runFile(ffmpeg, [
        '-hide_banner',
        '-loglevel', 'error',
        '-f', 'x11grab',
        '-draw_mouse', '0',
        '-video_size', `${cropWidth}x${cropHeight}`,
        '-i', input,
        '-frames:v', '1',
        '-vf', crosshair,
        '-f', 'image2pipe',
        '-vcodec', 'png',
        'pipe:1',
      ], { signal: exec.signal, binary: true })
      if (stdout.length === 0) throw new Error('ffmpeg produced no preview data')

      const attachments = ctx.get('attachments')
      if (attachments === undefined) throw new Error('the attachment service is not available; cannot return the preview')
      const ref = await attachments.saveImage({
        data: stdout,
        mediaType: 'image/png',
        name: 'preview.png',
      })
      return {
        screenWidth: screen.width,
        screenHeight: screen.height,
        region: { x: cropX, y: cropY, width: cropWidth, height: cropHeight },
        target: { x: targetX, y: targetY },
        image: imageMeta(ref),
      }
    },
  })

  const skill = loadSkill()
  ctx.inject(['skills'], (skillCtx) => {
    skillCtx.skills.register({
      name: skill.name,
      description: skill.description,
      whenToUse: skill.whenToUse,
      content: skill.content,
      source: 'runtime',
      invocation: { modelInvocable: true, userInvocable: true },
    })
  })
}
