import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { isDeepStrictEqual } from 'node:util'
import { apps, arrows, chord, describe, family, lookup, rows } from './keymap.js'
import { runCommand } from './commands.js'
import { resolve } from './shortcuts.js'
import { validTiming, holdMs, doubleMs } from './timing.js'

/** Private state shared with Hyprland, separate from application files. */
const dir = `${homedir()}/.config/omarchy-keymap/`
/** Single source of truth: first line holds the editor snapshot, remainder is generated Lua. */
const file = dir + 'bindings.lua'
/** Hyprland modifier names. */
const modifiers = { CapsLock: 'MOD3', Meta: 'SUPER', Control: 'CTRL', Alt: 'ALT', Shift: 'SHIFT' }
/** KeyboardEvent.code to XKB keysym. */
const symbols = {
  Enter: 'Return', Backspace: 'BackSpace', Space: 'space', Minus: 'minus', Equal: 'equal',
  BracketLeft: 'bracketleft', BracketRight: 'bracketright', Backslash: 'backslash', Semicolon: 'semicolon',
  Quote: 'apostrophe', Comma: 'comma', Period: 'period', Slash: 'slash', Backquote: 'grave', ContextMenu: 'Menu',
  PageUp: 'Prior', PageDown: 'Next', Home: 'Home', End: 'End', Delete: 'Delete'
}
/** ANSI physical codes (evdev + 8), in the same order as the editor rows. */
const codes = new Map([['Backquote', 49]])
/** Physical key positions on the US keyboard. */
const addresses = [
  [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22],
  [23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 51],
  [66, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 36],
  [50, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62],
  [37, 133, 64, 65, 108, 134, 135, 105]
]
for (const [i, row] of rows.entries()) {
  for (const [j, { code }] of row.entries()) {
    codes.set(code, addresses[i][j])
    if (!family(code)) symbols[code] ??= code.replace(/^(Key|Digit)/, '')
  }
}
for (const key of arrows) symbols[key] = key.slice(5)
for (let i = 1; i <= 12; i++) symbols[`F${i}`] = `F${i}`
/** Accept both symbolic and physical Omarchy defaults. */
const names = new Map(Object.entries(symbols).map(([key, sym]) => [sym.toUpperCase(), key]))
for (const [key, code] of codes) if (!family(key)) names.set(`CODE:${code}`, key)
/** @param {string} key Modifier with optional side. */
function modName(key) {
  /** Group before left/right specialization. */
  const base = family(key)
  if (!base) throw new Error(`无效修饰键：${key}`)
  return modifiers[base] + (base === key ? '' : key.endsWith('Left') ? '_L' : '_R')
}
/** @param {string} id Browser chord to Hyprland tokens. */
function tokens(id) {
  /** Canonical modifiers followed by one regular key. */
  const parts = id.split('+')
  /** Input key. */
  const key = parts.pop()
  if (!Object.hasOwn(symbols, key) || chord(parts, key) !== id) throw new Error(`无效按键：${id}`)
  return { mods: parts.map(modName), key: symbols[key] }
}
/** @param {string} path Destination. @param {string} data Complete replacement. */
function atomic(path, data) {
  writeFileSync(path + '.tmp', data, { mode: 0o600 })
  renameSync(path + '.tmp', path)
}
/** @param {string[]} cmd Fixed executable and argument vector. */
function run(...cmd) {
  /** Never pass a user command to the shell while applying. */
  const result = Bun.spawnSync(cmd, { timeout: 4000 })
  if (!result.success) throw new Error(result.stderr.toString().trim() || `${cmd[0]} failed`)
  return result.stdout.toString().trim()
}
/** @param {string} xkb Compiled US layout with Caps on the fifth-level modifier. */
function momentaryCaps(xkb) {
  // Consume inherited Lock only in letter selection. Keep lv5:caps_switch intact:
  // depressing Lock alongside Mod3 prevents Hyprland from matching Caps chords.
  /** Shift alone determines case, even when reloading with Caps Lock already on. */
  const alphabetic = /type\s+"ALPHABETIC"\s*\{[^}]*\};/
  if (!alphabetic.test(xkb)) throw new Error('无法配置字母大小写')
  return xkb.replace(alphabetic, `type "ALPHABETIC" {
    modifiers = Shift+Lock;
    map[Shift] = 2;
    map[Shift+Lock] = 2;
  };`)
}
/** @param {object} swaps Symmetric physical addresses. @param {string} revision Unique layout filename. */
function layout(swaps, revision) {
  /** Rename physical addresses, preserving all levels, actions and modifier maps. */
  const remap = new Map()
  for (const [a, b] of Object.entries(swaps)) {
    if (!codes.has(a) || !codes.has(b) || a === b || swaps[b] !== a) throw new Error('键位交换必须成对')
    remap.set(codes.get(a), codes.get(b))
  }
  /** Clearing the last Caps shortcut must not re-enable Caps Lock. */
  const xkb = momentaryCaps(run('xkbcli', 'compile-keymap', '--layout', 'us', '--options', 'lv5:caps_switch'))
  /** Rewrite only numeric keycode declarations. */
  const changed = xkb.replace(/^(\s*<\w+>\s*=\s*)(\d+);/gm, (line, prefix, code) => {
    if (!remap.has(+code)) return line
    /** New evdev address. */
    const target = remap.get(+code)
    remap.delete(+code)
    return `${prefix}${target};`
  })
  if (remap.size) throw new Error('当前 XKB 布局缺少所选按键')
  /** Reject invalid layouts before Hyprland can fall back to its default keyboard. */
  const path = dir + revision + '.xkb'
  atomic(path, changed + '\n')
  try {
    run('xkbcli', 'compile-keymap', '--test', '--input-format', '1', '--from-xkb', path)
  } catch (error) {
    unlinkSync(path)
    throw error
  }
}
/** @returns {{revision:string, system:object, raw:object}} Original callbacks before custom mappings. */
function inventory() {
  /** Tab-separated records emitted by the desktop bridge. */
  const [revision, ...lines] = readFileSync(dir + 'defaults', 'utf8').trimEnd().split('\n')
  /** Raw keys retain compositor case and modifier order for unbind. */
  const raw = {}, system = {}
  for (const line of lines) {
    /** One action group. */
    const [keys, label] = line.split('\t')
    /** Hyprland chord. */
    const parts = keys.toUpperCase().split(/\s*\+\s*/)
    /** Ignore non-keyboard and unsupported keys. */
    const key = names.get(parts.pop())
    /** Convert supported generic modifiers to browser names. */
    const mods = parts.map(part => Object.keys(modifiers).find(m => modifiers[m] === part))
    if (!key || mods.includes(undefined)) continue
    /** Canonical browser chord. */
    const id = chord(mods, key)
    raw[id] = keys
    system[id] = label
  }
  return { revision, system, raw }
}
/** @param {string} value Encode one printable Lua literal, not source. */
function quote(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw new Error('无效的单行文本')
  return JSON.stringify(value)
}
/** @param {string|object} action Reviewed action. @param {object} raw Original system shortcuts. */
function operation(action, raw) {
  if (typeof action === 'object') {
    /** Rebuild the launch wrapper from the displayed command. */
    const command = runCommand(action.command, action.mode, action.confirm)
    if (command !== action.launch) throw new Error('命令预览与执行内容不一致')
    return `command=${quote(command)}`
  }
  /** Stored kind and target. */
  const [type, value] = action.split(':')
  if (type === 'app' && apps.includes(value)) {
    if (value === 'Code' && !Bun.which('code')) throw new Error('未安装 Code，请从操作库选择已安装的编辑器')
    return `app=${quote(value)}`
  }
  if (action === 'cycle:next' || action === 'cycle:prev') return `step=${value === 'next' ? 1 : -1}`
  if (type !== 'send' && type !== 'nav') throw new Error('未知操作')
  /** Literal target, never resolved through user bindings. */
  const { mods, key } = tokens(value)
  /** System commands take precedence over client key events. */
  const target = type === 'send' && raw[lookup(raw, value)]
  if (target) return `target=${quote(target)}`
  return `mods=${quote(mods.join(' '))},key=${quote(key)},repeatable=${type === 'nav'}`
}
/** @param {string|object} binding One action or independent gesture handlers. @param {object} raw System callbacks. */
function handlers(binding, raw) {
  if (!binding?.timing) return operation(binding, raw)
  if (!validTiming(binding.timing)) throw new Error('无效的触发时机组合')
  /** A timed slot must contain a single action, never another group. */
  const entries = Object.entries(binding.timing).map(([phase, action]) => {
    if (!action || action.timing) throw new Error('无效的触发操作')
    return `[${quote(phase)}]={${operation(action, raw)}}`
  })
  return `holdMs=${holdMs},doubleMs=${doubleMs},timing={${entries.join(',')}}`
}
/** @param {object} state Complete editor snapshot. @param {object} raw Original system shortcuts. */
function compile(state, raw) {
  /** Displace defaults only for the affected chords. */
  const remove = new Set(), bindings = []
  /** Never bind both the generic action and a matching side in Hyprland. */
  const { routes } = resolve(state.bindings, raw)
  for (const { id, original, source } of routes) {
    /** Sides without a custom action must keep the original keycode, flags and callbacks. */
    const { mods, key } = tokens(id)
    /** Captured key strings are case-sensitive when unbinding. */
    const base = raw[original]
    if (base) remove.add(base)
    if (!source) {
      /** Physical defaults such as workspace digits use code:NN, not keysyms. */
      const symbol = base.split('+').at(-1).trim()
      bindings.push(`{keys=${quote([...mods, symbol].join(' + '))},original=${quote(base)}}`)
      continue
    }
    /** The winning user binding may cover both sides or just this one. */
    const action = state.bindings[source]
    bindings.push(`{keys=${quote([...mods, key].join(' + '))},label=${quote(describe(action))},${handlers(action, raw)}}`)
  }
  /** A new path forces Hyprland to reload even consecutive swaps. */
  const { revision, swaps } = state
  layout(swaps, revision)
  return `-- ${JSON.stringify(state)}\nreturn {revision=${quote(revision)},layout=${quote(revision + '.xkb')},remove={${[...remove].map(quote)}},rows={\n${bindings.join(',\n')}\n}}\n`
}
/** @param {string} source Generated file. */
function snapshot(source) { return JSON.parse(source.slice(3, source.indexOf('\n'))) }
/** @param {string} revision Ensure reload finished without configuration errors. */
function reload(revision) {
  run('hyprctl', 'reload')
  /** IPC reload may return before the compositor processes the configuration. */
  const until = performance.now() + 2500
  while (inventory().revision !== revision && performance.now() < until) Bun.sleepSync(25)
  /** Reject even a partially loaded configuration. */
  const errors = run('hyprctl', 'configerrors')
  if (errors || inventory().revision !== revision) throw new Error(errors || 'Hyprland 未加载新键位')
}
/** The desktop generation changes on every reload, even when the editor data stays identical.
 * @param {object} state Server snapshot. Several already-open tabs can share the same base. */
function editorRevision(state) {
  return state.editRevisions?.[0] ?? state.revision
}
/** @param {object} next Draft and revision originally loaded in this tab. */
function apply(next) {
  /** Keep exact previous Lua for rollback, not a reconstructed approximation. */
  const previous = readFileSync(file, 'utf8')
  /** Loaded and persisted generations must agree. */
  const old = snapshot(previous), { raw, revision } = inventory()
  if (old.revision !== revision) throw new Error('Hyprland 配置与磁盘不一致')
  if (next.revision !== revision && !old.editRevisions?.includes(next.revision)) {
    throw new Error('另一处已保存新键位。本页草稿未写入，请先记下更改再刷新。')
  }
  /** Only accept editor data, never a path or Lua from the client. */
  const state = { revision: crypto.randomUUID(), swaps: next.swaps, bindings: next.bindings, ignored: next.ignored ?? old.ignored ?? [] }
  if (!Array.isArray(state.ignored) || state.ignored.some(id => !Object.hasOwn(raw, id))) throw new Error('无效的忽略记录')
  // Never trust a client's list of revisions. A real edit invalidates every older tab.
  if (isDeepStrictEqual(state.swaps, old.swaps) && isDeepStrictEqual(state.bindings, old.bindings)
    && isDeepStrictEqual(state.ignored, old.ignored ?? [])) {
    state.editRevisions = old.editRevisions ?? [old.revision]
  }
  atomic(file, compile(state, raw))
  try {
    reload(state.revision)
  } catch (error) {
    atomic(file, previous)
    run('hyprctl', 'reload')
    unlinkSync(dir + state.revision + '.xkb')
    throw error
  }
  /** Older configurations without swaps had no layout file. */
  const previousLayout = dir + old.revision + '.xkb'
  if (existsSync(previousLayout)) unlinkSync(previousLayout)
  return editorRevision(state)
}
/** Check the client half of the established loopback connection. Linux also
 * lists IPv4 clients using dual-stack sockets under tcp6. A port by itself
 * is not an identity: match both endpoints, state and the desktop user's UID.
 * @param {{address:string,port:number}|null} peer Actual socket, never a forwarding header.
 * @param {number} port Editor listening port.
 */
function desktopPeer(peer, port) {
  if (peer?.address !== '127.0.0.1') return false
  /** Kernel endpoint notation: little-endian address and hexadecimal port. */
  const hex = value => value.toString(16).toUpperCase().padStart(4, '0')
  /** Match only a live client, not the listener or a TIME_WAIT entry. */
  const uid = String(process.getuid())
  for (const [table, address] of [['tcp', '0100007F'], ['tcp6', '0000000000000000FFFF00000100007F']]) {
    /** TCP_ESTABLISHED is 01. Split only the matching socket's fields. */
    const pair = ` ${address}:${hex(peer.port)} ${address}:${hex(port)} 01 `
    try {
      /** The browser may use a different connection for each save. */
      const sockets = readFileSync(`/proc/net/${table}`, 'utf8')
      /** The first field after the state is the transmit/receive queue. */
      const index = sockets.indexOf(pair)
      if (index !== -1) return sockets.slice(index + pair.length).split(/\s+/, 4)[3] === uid
    } catch (error) {
      if (!['EACCES', 'EPERM', 'ENOENT'].includes(error.code)) throw error
    }
  }
  return false
}
/** Authorize same-origin desktop tabs and explicit launcher credentials. */
export function liveRoutes() {
  /** Per-installation capability, passed in the launch URL fragment only. */
  const token = readFileSync(dir + 'token', 'utf8').trim()
  /** @param {Request} request Loopback-only editor request. @param {Bun.Server} server Serving socket. */
  async function settings(request, server) {
    /** Browser metadata blocks requests from unrelated pages, including other local ports. */
    const { headers, method } = request
    /** A missing Origin is normal on same-origin reads, not on writes. */
    const origin = headers.get('origin')
    if (headers.get('host') !== '127.0.0.1:8787' || headers.get('sec-fetch-site') !== 'same-origin' ||
        ((method === 'POST' || origin !== null) && origin !== 'http://127.0.0.1:8787')) {
      return new Response('Forbidden', { status: 403 })
    }
    /** A supplied but invalid credential must never downgrade to socket authorization. */
    const auth = headers.get('authorization')
    if (auth ? auth !== `Bearer ${token}` : !desktopPeer(server.requestIP(request), server.port)) {
      return new Response('Forbidden', { status: 403 })
    }
    try {
      if (method === 'POST') return Response.json({ revision: apply(await request.json()) })
      /** Only expose a configuration actually loaded by this desktop. */
      const state = snapshot(readFileSync(file, 'utf8')), { system, revision } = inventory()
      if (state.revision !== revision) throw new Error('Hyprland 配置与磁盘不一致')
      return Response.json({
        revision: editorRevision(state), system, swaps: state.swaps, bindings: state.bindings, ignored: state.ignored
      }, { headers: { 'Cache-Control': 'no-store' } })
    } catch (error) {
      return Response.json({ error: error.message }, { status: 400 })
    }
  }
  return { GET: settings, POST: settings }
}

if (import.meta.main && Bun.argv.includes('--init')) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!existsSync(file)) atomic(file, compile({ swaps: {}, bindings: {}, ignored: [], revision: crypto.randomUUID() }, {}))
  if (!existsSync(dir + 'token')) atomic(dir + 'token', crypto.randomUUID())
}
