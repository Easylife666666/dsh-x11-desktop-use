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
