import { modeLabel, t } from './i18n.js'
import { phaseName } from './timing.js'

/** Physical positions, in quarter-key units. */
export const rows = [
  'Escape Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace:8',
  'Tab:6 KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Backslash:6',
  'CapsLock:7 KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Enter:9',
  'ShiftLeft:9 KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight:11',
  'ControlLeft:5 MetaLeft:5 AltLeft:5 Space:25 AltRight:5 MetaRight:5 ContextMenu:5 ControlRight:5'
].map(row => row.split(' ').map(item => {
  /** Key code and relative width. */
  const [code, units = '4'] = item.split(':')
  return { code, units: Number(units) }
}))
/** Names shared by the keyboard, recorder and change review. */
const labels = {
  Escape: 'Esc', CapsLock: 'Caps', Meta: 'Super', Control: 'Ctrl', ContextMenu: 'Menu',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';',
  Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`', ArrowLeft: '←', ArrowDown: '↓', ArrowUp: '↑', ArrowRight: '→'
}
/** Canonical chord ordering. */
export const modifiers = ['CapsLock', 'Meta', 'Control', 'Alt', 'Shift']
/** @param {string} key KeyboardEvent.code or side-independent modifier. */
export function family(key) {
  return modifiers.find(mod => key === mod || key === mod + 'Left' || key === mod + 'Right')
}
/** @param {string} key Physical or logical code. */
export function name(key) {
  /** Modifier family, if any. */
  const mod = family(key)
  if (mod && mod !== key) return (key.endsWith('Left') ? t('左', 'L') : t('右', 'R')) + name(mod)
  return labels[key] || key.replace(/^(Key|Digit)/, '')
}
/** @param {string} id Canonical chord. */
export function pretty(id) { return id.split('+').map(name).join(' + ') }
/** @param {string[]} mods Active modifiers. @param {string} key Main key. */
export function chord(mods, key) {
  return [...modifiers.map(m => mods.find(k => family(k) === m)).filter(Boolean), key].join('+')
}
/** Resolve the most specific matching side before accepting either-side bindings.
 * @param {Record<string,string>} table Bindings. @param {string} id Trigger. */
export function lookup(table, id) {
  if (table[id]) return id
  /** A physical trigger can match a generic modifier, not the reverse. */
  const parts = id.split('+')
  /** Best key found. */
  let best
  /** Number of matching explicit sides. */
  let rank = -1
  for (const candidate of Object.keys(table)) {
    /** Candidate parts. */
    const tokens = candidate.split('+')
    if (tokens.length !== parts.length) continue
    /** Count exact matches only on otherwise compatible combinations. */
    let exact = 0
    if (tokens.every((t, i) => {
      if (t === parts[i]) { exact++; return true }
      return t === family(parts[i])
    }) && exact > rank) { best = candidate; rank = exact }
  }
  return best
}
/** Read-only examples, not a live desktop inventory. */
const systemLabels = {
  'Meta+KeyQ': ['关闭窗口', 'Close window'], 'Meta+KeyF': ['全屏', 'Fullscreen'],
  'Meta+KeyV': ['浮动窗口', 'Float window'], 'Meta+Space': ['应用启动器', 'App launcher'],
  'Meta+Alt+KeyF': ['宽度铺满', 'Full width'], 'Meta+Shift+KeyB': ['浏览器', 'Browser'],
  'Meta+Shift+Enter': ['终端', 'Terminal'],
  'Meta+KeyH': ['向左聚焦', 'Focus left'], 'Meta+KeyJ': ['向下聚焦', 'Focus down'],
  'Meta+KeyK': ['向上聚焦', 'Focus up'], 'Meta+KeyL': ['向右聚焦', 'Focus right'],
  ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`Meta+Digit${i + 1}`, [`工作区 ${i + 1}`, `Workspace ${i + 1}`]]))
}
/** Keep the chord table immutable while resolving display names in the current language.
 * @type {Record<string,string>} */
export const system = {}
for (const [id, [zh, en]] of Object.entries(systemLabels)) {
  Object.defineProperty(system, id, { enumerable: true, get: () => t(zh, en) })
}
Object.freeze(system)
/** Directions available in the navigation layer. */
export const arrows = ['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight']
/** @type {string[]} */
export const apps = ['Foot', 'BrowserOS', 'BrowserOS Neo', 'Files', 'Code']
/** Seed only the requested eight navigation bindings. */
export function initial() {
  /** @type {Record<string,string>} */
  const bindings = {}
  arrows.forEach((direction, i) => {
    for (const shift of ['', 'Shift+']) bindings[`CapsLock+${shift}Key${'HJKL'[i]}`] = `nav:${shift}${direction}`
  })
  return { swaps: {}, bindings }
}
/** Swap physical addresses in disjoint pairs. Repeating a pair undoes it.
 * @param {Record<string,string>} swaps Pairs. @param {string} a First slot. @param {string} b Second slot. */
export function swap(swaps, a, b) {
  if (swaps[a] === b) { delete swaps[a]; delete swaps[b]; return }
  if (a === b || swaps[a] || swaps[b]) return
  swaps[a] = b
  swaps[b] = a
}
/** @param {object} timing Phase map. @param {Function} format Compact keycap label or full review text. */
function describeTiming(timing, format) {
  return Object.entries(timing).map(([phase, action]) => `${phaseName(phase)}：${format(action)}`).join(' · ')
}
/** @param {string|object} action Stored operation or shortcut. */
export function describe(action) {
  if (!action) return t('未绑定', 'Unbound')
  if (action.timing) return describeTiming(action.timing, describe)
  if (typeof action === 'object') return t(action.label, action.labelEn ?? action.label)
  /** Stored kind and payload. */
  const [type, value] = action.split(':')
  if (type === 'cycle') return value === 'next' ? t('下个窗口', 'Next window') : t('上个窗口', 'Previous window')
  if (type === 'app') return value
  if (type === 'nav') return (value.startsWith('Shift+') ? t('选取 ', 'Select ') : '') + name(value.split('+').at(-1))
  return pretty(value)
}
/** @param {string|object} action Show the complete change, even for two identically named presets. */
export function describeBinding(action) {
  if (action?.timing) return describeTiming(action.timing, describeBinding)
  return action && typeof action === 'object' ? `${describe(action)} · ${modeLabel(action.mode, action.confirm)} · ${action.command}` : describe(action)
}
/** @param {ReturnType<typeof initial>} before Applied snapshot. @param {ReturnType<typeof initial>} after Draft. */
export function changes(before, after) {
  /** @type {{text:string,undo:Function}[]} */
  const result = []
  for (const [from, to, label] of [[before, after, t('解除交换', 'Undo swap')], [after, before, t('交换', 'Swap')]]) {
    for (const [a, b] of Object.entries(from.swaps)) {
      if (a >= b || to.swaps[a] === b) continue
      result.push({ text: `${label} · ${name(a)} ↔ ${name(b)}`, undo() {
        for (const code of [a, b]) if (after.swaps[code]) swap(after.swaps, code, after.swaps[code])
        if (before.swaps[a] === b) swap(after.swaps, a, b)
      } })
    }
  }
  for (const id of new Set([...Object.keys(before.bindings), ...Object.keys(after.bindings)])) {
    /** Previously applied action. */
    const old = before.bindings[id]
    /** Current draft action. */
    const next = after.bindings[id]
    if (old === next || (old && next && typeof old === 'object' && JSON.stringify(old) === JSON.stringify(next))) continue
    result.push({ text: `${pretty(id)} · ${describeBinding(old)} → ${describeBinding(next)}`, undo() {
      if (old) after.bindings[id] = old
      else delete after.bindings[id]
    } })
  }
  return result
}
/** Stable window order and a separate history of focus, confined to this page. */
export class Desktop {
  /** Example windows across workspaces. */
  windows = ['Foot', 'BrowserOS', 'Foot', 'BrowserOS Neo', 'Foot']
  /** Most recent first. */
  history = [1, 2, 4, 3, 0]
  /** @param {number} index Window index. */
  focus(index) {
    this.history = [index, ...this.history.filter(i => i !== index)]
    return `${this.windows[index]} #${index + 1}`
  }
  /** Last window operation, translated without replaying it. @type {() => string} */
  result
  /** @param {string} zh Chinese status. @param {string} en English status. @param {string} title Focused window. */
  report(zh, en, title = '') {
    this.result = () => t(zh, en) + title
    return this.result()
  }
  /** @param {string} action Application or cycling action. */
  run(action) {
    /** Action type and application or direction. */
    const [type, value] = action.split(':')
    if (type === 'app') {
      /** Exact app identity, not a partial match. */
      const recent = this.history.find(i => this.windows[i] === value)
      if (recent === undefined) return this.report('启动 ', 'Launched ', this.focus(this.windows.push(value) - 1))
      if (recent === this.history[0]) return this.report('保持聚焦 ', 'Already focused: ', this.focus(recent))
      return this.report('聚焦 ', 'Focused ', this.focus(recent))
    }
    /** Active window ID. */
    const active = this.history[0]
    /** Stable order independent of focus. */
    const group = this.windows.flatMap((app, i) => app === this.windows[active] ? [i] : [])
    if (group.length < 2) return this.report('当前应用只有一个窗口', 'This app has only one window')
    /** New position in the active application's cycle. */
    const next = (group.indexOf(active) + (value === 'next' ? 1 : -1) + group.length) % group.length
    return this.report('切到 ', 'Switched to ', this.focus(group[next]))
  }
}

/** Move a selection's active end, retaining its anchor when extending.
 * @param {string} text Contents. @param {number} anchor Fixed end. @param {number} cursor Moving end. @param {string} target Navigation chord. */
export function move(text, anchor, cursor, target) {
  /** One of four arrow keys. */
  const direction = target.split('+').at(-1)
  /** Selected or collapsed. */
  const extend = target.startsWith('Shift')
  /** Start of the current line. */
  const start = text.lastIndexOf('\n', cursor - 1) + 1
  /** End of the current line. */
  const end = text.indexOf('\n', cursor)
  /** Resulting caret position. */
  let dest = cursor
  if (direction === 'Home') dest = start
  if (direction === 'End') dest = end === -1 ? text.length : end
  if (direction === 'ArrowLeft') dest = !extend && anchor !== cursor ? Math.min(anchor, cursor) : Math.max(0, cursor - 1)
  if (direction === 'ArrowRight') dest = !extend && anchor !== cursor ? Math.max(anchor, cursor) : Math.min(text.length, cursor + 1)
  if (direction === 'ArrowUp' && start) dest = Math.min(start - 1, text.lastIndexOf('\n', start - 2) + 1 + cursor - start)
  if (direction === 'ArrowDown' && end !== -1) {
    /** End of the following line. */
    const next = text.indexOf('\n', end + 1)
    dest = Math.min(next === -1 ? text.length : next, end + 1 + cursor - start)
  }
  return [extend ? anchor : dest, dest]
}
