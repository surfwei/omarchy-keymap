import { rows, family, modifiers, name, pretty, chord, lookup, system as examples, arrows, apps, initial, swap, describe, describeBinding, changes, Desktop, move } from './keymap.js'
import { createLibrary } from './library.js'
import { generic, inbox, resolve } from './shortcuts.js'
import { isEnglish, t } from './i18n.js'
import { phases, gestures, phaseName, defaultPhase, slots, pack, previewKeys, holdMs, doubleMs } from './timing.js'
import { encodeConfig, decodeConfig } from './backup.js'

/** @param {string} id Element ID. */
const el = id => document.getElementById(id)
/** @param {string} tag Tag name. @param {string} text Accessible text. @param {string} css Utility classes. */
function node(tag, text = '', css = '') {
  /** New element; key names are text, never markup. */
  const item = document.createElement(tag)
  item.textContent = text
  item.className = css
  return item
}
/** Static choices stay in place across language changes. @type {{item:HTMLOptionElement,zh:string,en:string}[]} */
const choices = []
/** @param {HTMLSelectElement} select Choice list. @param {string} value Stable action.
 * @param {string} zh Default label. @param {string} en English label, if different. */
function option(select, value, zh, en = zh) {
  /** Keep the selection tied to the action, not the displayed label. */
  const item = new Option(t(zh, en), value)
  select.add(item)
  if (zh !== en) choices.push({ item, zh, en })
}

/** Live pages must never fall back to simulated success after an API error. */
const live = document.documentElement.hasAttribute('data-live')
/** @param {object} [state] Omit for a read. */
async function settings(state) {
  /** Take the launcher capability out of the URL before normal hash routing. */
  if (location.hash.startsWith('#token=')) {
    sessionStorage.setItem('keymap.token', location.hash.slice(7))
    history.replaceState(null, '', location.pathname)
  }
  /** A manually opened tab authenticates through the local desktop connection. */
  const token = sessionStorage.getItem('keymap.token')
  /** Only a confirmed draft is submitted. */
  const response = await fetch('/api/keymap', {
    method: state ? 'POST' : 'GET',
    headers: token ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' },
    body: state && JSON.stringify(state), signal: AbortSignal.timeout(15000)
  })
  if (response.status === 403) throw new Error(t('请从应用菜单重新打开 Omarchy Keymap。', 'Reopen Omarchy Keymap from the app menu.'))
  /** Authenticated snapshot or a readable configuration error. */
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}
/** Initial state, including the desktop revision used for stale-tab detection. */
const loaded = live ? await settings().catch(error => {
  el('environment').textContent = error.message
  el('keyboardPage').hidden = true
  throw error
}) : initial()
/** Read-only system bindings are separate from editable state. */
const system = live ? loaded.system : examples
/** Applied settings are never edited in place. */
let applied = { swaps: loaded.swaps, bindings: loaded.bindings, ignored: loaded.ignored ?? [] }
/** Bindings are replaced, not mutated. Only the editable containers need copies. */
function copySettings({ swaps, bindings, ignored }) {
  return { swaps: { ...swaps }, bindings: { ...bindings }, ignored: [...ignored] }
}
/** One draft shared by all editing interactions. */
let draft = copySettings(applied)
/** A file is a replacement candidate until the review is confirmed. */
let beforeImport = null
/** Active slot follows the selected key into the library and back. */
let phase = ''
/** Current inbox filter survives a round trip through the keyboard. */
let filter = 'pending'
/** Original shortcuts affected by the current logical bindings. */
let conflicts = resolve(draft.bindings, system).conflicts
/** Separately remembered modifier layers. */
const layers = { edit: ['CapsLock'], system: ['Meta'], test: ['CapsLock'] }
/** @type {'edit'|'system'|'test'} */
let page = 'edit'
/** Selected logical key, independent of its original position. */
let selected = ''
/** Null when idle, empty before the first click, otherwise a physical address. @type {string|null} */
let first = null
/** @type {Map<string,HTMLButtonElement>} */
const keys = new Map()
/** @type {Map<string,HTMLSelectElement>} */
const targets = new Map()
/** @type {string[]} */
const mainKeys = [...rows.flat().map(k => k.code).filter(k => !family(k)), ...arrows, 'Backquote', 'Home', 'End', 'PageUp', 'PageDown', 'Delete', ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`)]
/** Session-only test desktop. */
const desktop = new Desktop()
/** @type {HTMLTextAreaElement} */
const text = el('text')
/** @type {Set<string>} Physical modifiers currently held while testing or recording. */
const held = new Set()
/** Preserve the full chord when the user releases a modifier before the main key. */
const pressed = new Map()
/** One preview per gesture; never dispatch to the OS. */
const preview = previewKeys(simulate)
/** @type {'trigger'|'target'|null} */
let recording = null
/** Last modifier chord heard by the recorder, independent of keyboard layout language. */
let heard = ''
/** Ongoing feedback, until the next keyboard interaction. @type {[string,string]|null} */
let notice = null
/** Current destination, empty for a new choice and null for an incomplete chord. @type {string|null} */
let routeTarget = ''
/** Pure formatter for the most recent simulation, including its original cursor position. */
let testResult = () => t('点击上方键帽试按', 'Click a key above to test it')

/** Key-first picking retains the logical key while the library is open. */
let picking = ''
/** @type {object|string|null} Library action or direct link to a system shortcut. */
let pending = null
/** Library entry options, consumed by the next hash transition. */
let request
/** Editor and library share the same command picker and immutable snapshots. */
const library = createLibrary(action => {
  pending = action
  location.hash = 'edit'
})

/** @param {boolean} custom Open the shell form. @param {object} [action] Restore an existing operation. */
function browse(custom, action) {
  picking = selected
  request = { custom, action, target: trigger() }
  location.hash = 'library'
}

/** Resolve swaps once, on input only. Never transform an emitted target. @param {string} physical Physical key. */
function logical(physical) {
  if (page === 'system') return physical
  return (page === 'edit' ? draft : applied).swaps[physical] || physical
}
/** @param {string} key Logical main key. */
function trigger(key = selected) { return chord(layers[page], key) }
/** @param {string} key Logical main key. */
function actionAt(key) {
  /** Exact binding for editing; simulation can inherit a generic binding. */
  const id = trigger(key)
  if (page === 'system') return system[lookup(system, id)]
  if (page === 'edit') return draft.bindings[id]
  return applied.bindings[lookup(applied.bindings, id)]
}
/** @param {string} key Modifier, possibly sided. */
function toggle(key) {
  /** Currently selected modifiers. */
  const mods = layers[page]
  layers[page] = mods.filter(m => family(m) !== family(key))
  if (!mods.includes(key)) layers[page].push(key)
  selected = ''
  render()
}
/** @param {string} physical Keyboard slot. */
function pick(physical) {
  if (first !== null) {
    if (!first) {
      if (draft.swaps[physical]) {
        swap(draft.swaps, physical, draft.swaps[physical])
        first = null
        render(['已暂存解除交换。', 'Swap removed from the draft.'])
      } else { first = physical; render() }
      return
    }
    if (physical === first) { first = ''; render(); return }
    if (draft.swaps[physical]) { render(['第二个键已交换，请先解除原配对。', 'That key is already paired. Undo its swap first.']); return }
    swap(draft.swaps, first, physical)
    first = null
    render()
    return
  }
  /** Displayed identity, including swapped modifiers. */
  const key = logical(physical)
  if (family(key)) { toggle(key); return }
  if (page === 'test') {
    /** Keyboard and assistive activation synthesize a quick tap. */
    const id = trigger(key)
    preview.down(id, actionAt(key))
    preview.up(id)
    return
  }
  phase = ''
  if (pending) {
    selected = key
    assignOperation()
    return
  }
  selected = selected === key ? '' : key
  render()
  if (selected) {
    inspect()
    el('inspector').scrollIntoView({ block: 'nearest' })
  }
}
/** Construct buttons once so repeated updates keep keyboard focus. */
function buildBoard() {
  for (const row of rows) {
    /** One staggered ANSI row. */
    const line = node('div', '', 'row')
    for (const { code, units } of row) {
      /** Physical slot. */
      const button = node('button')
      button.style.setProperty('--units', units)
      /** Pointer events measure real holds; clicks with zero detail also support accessible activation. */
      button.onclick = event => {
        if (page !== 'test' || family(logical(code)) || !event.detail) pick(code)
      }
      button.onpointerdown = event => {
        if (page !== 'test' || event.button !== 0 || family(logical(code))) return
        /** Capture so lifting outside the key also finishes the gesture. */
        const key = logical(code), id = trigger(key)
        button.setPointerCapture(event.pointerId)
        pressed.set(event.pointerId, id)
        preview.down(id, actionAt(key), true)
      }
      button.onpointerup = event => releaseKey(event.pointerId)
      button.onlostpointercapture = event => releaseKey(event.pointerId, true)
      keys.set(code, button)
      line.append(button)
    }
    el('board').append(line)
  }
  for (const mod of ['', ...modifiers]) {
    /** Toolbar selects either side. Keyboard modifier buttons select a particular side. */
    const button = node('button')
    button.dataset.mod = mod
    /** Reset or toggle the entire modifier family. */
    button.onclick = () => {
      if (mod && layers[page].some(k => family(k) === mod)) {
        layers[page] = layers[page].filter(k => family(k) !== mod)
        selected = ''
        render()
      } else if (mod) toggle(mod)
      else { layers[page] = []; selected = ''; render() }
    }
    el('layers').append(button)
  }
}
/** Short system labels for one-unit English keycaps; full descriptions remain in the inspector. */
const systemCaps = {
  'Close window': 'Close', 'Float window': 'Float', 'App launcher': 'Launcher',
  'Focus left': '← Focus', 'Focus down': '↓ Focus', 'Focus up': '↑ Focus', 'Focus right': '→ Focus'
}
/** Keep long combinations readable on one-unit keys; the title and editor retain the full names.
 * @param {string|object} action Binding. @param {string} detail Full description. */
function summary(action, detail) {
  if (page === 'system' && isEnglish()) return systemCaps[detail] || detail.replace('Workspace ', 'WS ')
  if (action?.timing) {
    /** The full per-slot descriptions remain in the accessible name and title. */
    const count = Object.keys(action.timing).length
    if (count > 1) return t(`${count} 种时机`, `${count} triggers`)
  }
  if (typeof action !== 'string' || !action.startsWith('send:')) return detail
  /** Compact modifier names only when needed. */
  const label = detail.replaceAll(' + ', '+').replaceAll('左', 'L').replaceAll('右', 'R')
  if (label.length <= 7) return label
  return label.replace('Super', 'Su').replace('Shift', 'Sh').replace('Alt', 'A').replace('Ctrl', 'C')
}
/** Include reversible migration decisions in the same transaction as key edits. */
function draftChanges() {
  /** Undo runs against the current draft, never the applied snapshot. */
  const result = changes(applied, draft)
  for (const id of new Set([...applied.ignored, ...draft.ignored])) {
    /** A restored default no longer needs a separate inbox decision. */
    const ignored = draft.ignored.includes(id)
    if (ignored === applied.ignored.includes(id) || !conflicts.has(id)) continue
    result.push({
      text: `${ignored ? t('忽略', 'Ignore') : t('移回待迁移', 'Return to inbox')} · ${pretty(id)} · ${system[id]}`,
      /** Revert only this decision. */
      undo() { setIgnored(id, !ignored) }
    })
  }
  return result
}
/** @param {string} id System chord. @param {boolean} value Whether to hide the reminder. */
function setIgnored(id, value) {
  draft.ignored = draft.ignored.filter(key => key !== id)
  if (value) draft.ignored.push(id)
}
/** @param {object} row One original shortcut. @param {string} label Localized action. @param {Function} handler Row action. @param {string} css Styling. */
function rowButton(row, label, handler, css = 'link') {
  /** Buttons remain distinguishable when several rows have the same action. */
  const button = node('button', label, css)
  button.setAttribute('aria-label', `${label} · ${pretty(row.id)}`)
  button.onclick = handler
  return button
}
/** Begin an operation-first assignment. The saved target always points at the original callback. @param {string} id */
function migrate(id) {
  pending = `send:${id}`
  layers.edit = []
  location.hash = 'edit'
}
/** @param {object} lists Resolved queue sections. @param {number} count Net staged changes. */
function renderMigrations(lists, count) {
  /** Preserve keyboard position when an action moves a row to another list. */
  const focus = el('migrationRows').contains(document.activeElement)
  /** Filters are native buttons; their text and counts follow the draft. */
  const labels = { pending: t('待迁移', 'Pending'), ignored: t('已忽略', 'Ignored'), migrated: t('已迁移', 'Migrated') }
  for (const button of el('migrationFilters').children) {
    /** Filter name. */
    const key = button.dataset.filter
    button.textContent = `${labels[key]} (${lists[key].length})`
    button.setAttribute('aria-pressed', key === filter)
  }
  el('migrationStatus').textContent = count
    ? t(`包含 ${count} 项未应用更改，点击「应用」保存`, `${count} pending changes. Click Apply to save.`)
    : t('显示已应用的配置', 'Showing applied settings')
  /** Only migrated rows have a destination. */
  const moved = filter === 'migrated'
  el('destinationHeading').hidden = !moved
  el('migrationTable').hidden = !lists[filter].length
  el('migrationEmpty').hidden = !el('migrationTable').hidden
  el('migrationEmpty').textContent = {
    pending: t('没有待迁移的快捷键。覆盖系统绑定后，原操作会显示在这里。', 'Nothing pending. Overridden system actions will appear here.'),
    ignored: t('没有已忽略的操作。', 'No ignored actions.'),
    migrated: t('还没有迁移到其他键位的操作。', 'No system actions have been moved yet.')
  }[filter]
  el('migrationRows').replaceChildren(...lists[filter].map(row => {
    /** One row per original system chord, even with separate left/right actions. */
    const tr = node('tr')
    /** Custom trigger and action pairs. */
    const overrides = node('td')
    for (const id of row.overrides) overrides.append(node('div', `${pretty(id)} → ${describe(draft.bindings[id])}`))
    tr.append(node('th', pretty(row.id)), node('td', system[row.id]), overrides)
    if (moved) tr.append(node('td', row.destinations.map(pretty).join(' · ')))
    /** Original action is never deleted from the read-only system inventory. */
    const actions = node('td')
    if (!moved) {
      actions.append(rowButton(row, t('迁移', 'Move'), () => migrate(row.id), 'outlineBtn mr-2'))
      actions.append(rowButton(row, filter === 'ignored' ? t('取消忽略', 'Unignore') : t('忽略', 'Ignore'), () => {
        setIgnored(row.id, filter !== 'ignored')
        render()
      }))
    }
    actions.append(rowButton(row, t('恢复默认', 'Restore default'), () => {
      for (const id of row.overrides) delete draft.bindings[id]
      render()
    }))
    tr.append(actions)
    return tr
  }))
  if (focus) el('migrationFilters').querySelector('[aria-pressed=true]').focus()
}
/** @param {[string,string]|null} message Bilingual feedback or normal guidance. */
function render(message = null) {
  notice = message
  /** Current layer. */
  const mods = layers[page]
  /** Pending actions and swaps. */
  conflicts = resolve(draft.bindings, system).conflicts
  /** List and badge reflect exactly what would be applied. */
  const lists = inbox(conflicts, draft.ignored)
  /** All changes, including ignore and unignore. */
  const count = draftChanges().length
  el('migrationBadge').hidden = !lists.pending.length
  el('migrationBadge').textContent = lists.pending.length ? `(${lists.pending.length})` : ''
  for (const button of [el('apply'), el('migrationApply')]) {
    button.textContent = t('应用', 'Apply') + (count ? ` (${count})` : '')
    button.disabled = !count || first !== null
  }
  if (!el('migrations').hidden) { renderMigrations(lists, count); return }
  el('tools').hidden = page !== 'edit'
  el('assignment').hidden = !pending
  el('swap').disabled = Boolean(pending)
  el('importConfig').disabled = Boolean(pending) || first !== null
  el('exportConfig').textContent = count ? t('导出草稿', 'Export draft') : t('导出配置', 'Export settings')
  el('pendingAction').textContent = typeof pending === 'string'
    ? t(`正在迁移「${system[pending.slice(5)]}」。选择修饰键，再点击新的键帽或录制触发键。`, `Moving “${system[pending.slice(5)]}”. Choose modifiers and a new key, or record a shortcut.`)
    : pending ? t('选择修饰键层，再点击键帽绑定：', 'Choose a modifier layer, then click a key to bind: ') + describeBinding(pending) : ''
  el('note').hidden = page === 'edit'
  el('note').textContent = page === 'system'
    ? live ? t('只读 · Hyprland 原始绑定', 'Read-only · Original Hyprland bindings') : t('只读 · 示例绑定，按原始键位显示', 'Read-only · Sample bindings on the original layout')
    : t('仅模拟已应用的配置', 'Testing applied settings only') + (count ? t(` · 还有 ${count} 项未应用`, ` · ${count} pending`) : '')
  /** Physical pairing replaces the modifier layer, not the current draft. */
  const pairing = first !== null
  el('title').textContent = pairing
    ? first ? t('选择第二个键', 'Choose the second key') : t('选择第一个键', 'Choose the first key')
    : { edit: t('键位映射', 'Key mappings'), system: t('系统默认', 'System defaults'), test: t('试按键位', 'Try keys') }[page]
  el('layers').hidden = pairing
  el('swapGuide').hidden = !pairing
  el('swapGuide').textContent = !pairing ? '' : first
    ? t(`2 / 2　已选 ${name(first)}，点击要与它交换的键帽。`, `2 / 2　${name(first)} selected. Click the key to swap it with.`)
    : t('1 / 2　点击下方键盘上的一个键帽，开始交换。', '1 / 2　Click a key on the keyboard below to start a swap.')
  el('swap').textContent = pairing ? t('取消交换', 'Cancel swap') : t('交换键位', 'Swap keys')
  el('swap').className = pairing ? 'primary' : 'outlineBtn'
  el('recordTrigger').hidden = page !== 'edit' || pairing || (Boolean(pending) && typeof pending !== 'string')
  el('inspector').hidden = !selected
  el('sandbox').hidden = page !== 'test'
  if (!pairing) for (const button of el('layers').children) {
    /** Generic toolbar modifier. */
    const mod = button.dataset.mod
    /** Active side if selected from an actual keycap. */
    const active = mods.find(key => family(key) === mod)
    button.textContent = mod ? name(active || mod) : t('无修饰', 'No modifiers')
    button.setAttribute('aria-pressed', mod ? Boolean(active) : !mods.length)
  }
  for (const [physical, button] of keys) {
    /** Keycap after exchange. */
    const key = logical(physical)
    /** Displayed binding. */
    const action = pairing ? null : actionAt(key)
    /** A modifier layer is not a physical selection. */
    const active = !pairing && (mods.includes(key) || mods.includes(family(key)))
    /** The first key must be marked selected visually and for assistive technology. */
    const chosen = pairing ? first === physical : selected === key
    /** Compact label. */
    const detail = !action ? '' : page === 'system' ? action : describe(action)
    button.className = ['key', family(key) && 'mod', name(key).length > 3 && 'wideName', active && 'active', action && 'bound', chosen && 'chosen'].filter(Boolean).join(' ')
    button.replaceChildren(node('span', name(key)))
    if (detail) button.append(node('small', summary(action, detail), typeof action === 'string' && arrows.includes(action.slice(4)) ? 'arrow' : ''))
    /** Physical-key badge is deliberately separate from the new name. */
    const origin = key === physical ? '' : t('原 ', 'Was ') + name(physical)
    if (origin) button.append(node('sup', origin, name(key).length === 1 && name(physical).length === 1 ? 'corner' : ''))
    button.title = [name(key), detail, origin].filter(Boolean).join(' · ')
    button.setAttribute('aria-label', button.title)
    button.setAttribute('aria-pressed', Boolean(active || chosen))
  }
  el('status').textContent = notice ? t(...notice) : hint(count)
}
/** @param {number} count Number of pending changes. */
function hint(count) {
  if (first) return t('再点一次已选键可重选，按 Esc 取消交换。', 'Click the selected key again to start over, or press Esc to cancel.')
  if (first === '') return t('点击带有原键角标的键帽可解除交换。按 Esc 取消。', 'Click a key with a badge to undo its swap. Press Esc to cancel.')
  if (page === 'system') return t('切换修饰键层，点键帽查看原始绑定。', 'Choose a modifier layer and click a key to see its default binding.')
  if (page === 'test') return t('屏幕键盘使用上方修饰层；实体键盘以实际按住的键为准。', 'On-screen keys use the layer above. On your keyboard, hold the modifiers you want to test.')
  if (count) return t(`${count} 项更改已自动暂存，点击「应用」查看差异。`, `${count} ${count === 1 ? 'change' : 'changes'} staged. Click Apply to review.`)
  return t('点击键帽设置操作，点击左右修饰键可区分两侧。', 'Click a key to assign an action. Click a left or right modifier to use that side only.')
}

/** Create the action choices, leaving a blank selection until an explicit choice. */
function buildActions() {
  for (const [key, labels] of Object.entries(phases)) option(el('phase'), key, ...labels)
  el('phase').onchange = () => {
    /** Retime the selected action; other bound slots cannot be replaced here. */
    const next = el('phase').value
    /** Copy even after undo, which can share an applied snapshot. */
    const timing = { ...slots(actionAt(selected)) }
    if (timing[phase]) {
      timing[next] = timing[phase]
      delete timing[phase]
      draft.bindings[trigger()] = pack(timing)
    }
    phase = next
    render()
    inspect()
  }
  for (const mod of modifiers) {
    /** Label above a side picker. */
    const box = node('div')
    /** Modifier selector. */
    const select = node('select')
    select.id = `send${mod}`
    /** Visible field name. */
    const label = node('label', name(mod))
    label.htmlFor = select.id
    option(select, '', '无', 'None')
    if (mod === 'CapsLock') option(select, mod, '按下', 'Pressed')
    else {
      option(select, mod, '任意', 'Either')
      option(select, mod + 'Left', '左', 'Left')
      option(select, mod + 'Right', '右', 'Right')
    }
    select.onchange = send
    targets.set(mod, select)
    box.append(label, select)
    el('targets').append(box)
  }
  option(el('mainKey'), '', '选择按键', 'Choose a key')
  for (const key of mainKeys) option(el('mainKey'), key, name(key))
  el('mainKey').onchange = send
  option(el('appAction'), '', '选择操作', 'Choose an action')
  for (const app of apps) option(el('appAction'), 'app:' + app, `聚焦或启动 · ${app}`, `Focus or launch · ${app}`)
  option(el('appAction'), 'cycle:next', '应用内 · 下一个窗口', 'In this app · Next window')
  option(el('appAction'), 'cycle:prev', '应用内 · 上一个窗口', 'In this app · Previous window')
  option(el('navigation'), '', '选择方向', 'Choose a direction')
  for (const shift of ['', 'Shift+']) for (const arrow of arrows) {
    option(el('navigation'), `nav:${shift}${arrow}`, `${shift ? '选取' : '移动'} ${name(arrow)}`, `${shift ? 'Select' : 'Move'} ${name(arrow)}`)
  }
  for (const id of ['appAction', 'navigation']) {
    el(id).options[0].disabled = true
    el(id).onchange = () => stage(el(id).value)
  }
  el('mainKey').options[0].disabled = true
  for (const button of el('types').children) {
    /** Library entry points open the same picker as the top navigation. */
    const kind = button.dataset.kind
    button.onclick = () => kind === 'operation' || kind === 'custom' ? browse(kind === 'custom') : showKind(kind)
  }
}
/** @param {string} kind Action section to display. */
function showKind(kind) {
  el('boundOperation').hidden = kind !== 'operation' && kind !== 'custom'
  for (const button of el('types').children) {
    /** Action section ID. */
    const id = button.dataset.kind
    button.setAttribute('aria-pressed', id === kind)
    if (id !== 'operation' && id !== 'custom') el(id).hidden = id !== kind
  }
}
/** @param {string} target Logical destination. */
function setTarget(target) {
  /** Chord pieces. */
  const parts = target.split('+')
  el('mainKey').value = parts.pop()
  for (const [mod, select] of targets) select.value = parts.find(k => family(k) === mod) || ''
  routeTarget = target
  renderRoute()
}
/** Display the current destination without changing any of the target controls. */
function renderRoute() {
  if (routeTarget === null) {
    el('route').textContent = t('请选择目标键，未完成的组合不会替换已有操作。', 'Choose a target key. An incomplete shortcut won’t replace the current action.')
    return
  }
  el('route').textContent = routeTarget ? destination(routeTarget) : t('选择目标键或直接录制；优先匹配系统绑定，否则发送给前台应用。', 'Choose a key or record a shortcut. System bindings take priority; otherwise the active app receives it.')
}
/** @param {string|object} action Action or system description. Only update labels, not form state. */
function renderSelection(action) {
  el('trigger').textContent = pretty(trigger())
  el('current').textContent = page === 'system' ? action || t('未绑定', 'Unbound') : describe(action)
  el('boundCommand').textContent = typeof action === 'object' ? describeBinding(action) : ''
  /** Report coverage without blocking the user's edit or replacing the default. */
  const id = generic(trigger())
  /** When both sides have separate overrides they still share one inbox entry. */
  const row = conflicts.get(id)
  el('coverage').hidden = page !== 'edit' || !row?.overrides.includes(trigger())
  if (!el('coverage').hidden) {
    el('coverage').textContent = t(`自定义优先，将覆盖系统操作「${system[id]}」。`, `Your shortcut overrides “${system[id]}”. `)
      + (row.destinations.length ? t('原操作已迁移。', 'Original action moved.') : draft.ignored.includes(id)
        ? t('已忽略此提醒。', 'Reminder ignored.') : t('可稍后在「待迁移」中处理。', 'You can move it later in Migrations.'))
  }
}
/** Show the editable slot, not a whole timing group, to the action controls. */
function selectedAction() {
  /** Existing single actions behave exactly as before. */
  const binding = actionAt(selected)
  return phase ? slots(binding)[phase] : binding
}
/** Refresh timing controls without changing the action or an incomplete target. */
function renderTiming() {
  /** Bound gestures remain individually selectable and removable. */
  const timing = slots(actionAt(selected))
  /** An unassigned key defaults to immediate press. */
  const current = phase || 'press'
  /** Only compatible, unoccupied destinations may receive the current action. */
  const others = Object.keys(timing).filter(key => key !== current)
  /** Adding a companion reserves Tap for the existing direct action. */
  const converting = others.some(key => !gestures.includes(key))
  /** Both long-press variants occupy the same slot. Change mode by editing that slot. */
  const alternate = timing.hold ? 'holdRepeat' : timing.holdRepeat ? 'hold' : ''
  for (const item of el('phase').options) {
    item.disabled = others.length > 0 && (!gestures.includes(item.value) || others.includes(item.value)
      || (converting && item.value === 'tap')
      || (item.value === alternate && !['hold', 'holdRepeat'].includes(current)))
  }
  el('phase').value = current
  /** Offer companion slots next to the timing selector. */
  const buttons = el('otherPhases')
  buttons.replaceChildren()
  for (const key of gestures) {
    if (current === key || key === alternate || (!timing[current] && !timing[key])) continue
    if (!gestures.includes(current) && (!timing[current] || key === 'tap')) continue
    /** Switching to an empty slot does not change the draft until an action is set. */
    const button = node('button', timing[key] ? `${phaseName(key)} · ${describe(timing[key])}` : `+ ${phaseName(key)}`, 'outlineBtn')
    button.onclick = () => { phase = key; inspect(); el('phase').focus() }
    buttons.append(button)
  }
  /** Return from an empty companion slot without changing the original timing. */
  if (converting) {
    /** Direct actions are exclusive, so this is the only prior slot. */
    const original = others[0]
    /** Show the conversion explicitly before the user commits to it. */
    const back = node('button', t('取消添加', 'Cancel addition'), 'link')
    back.onclick = () => { phase = original; inspect() }
    buttons.append(back)
    el('phaseHelp').textContent = t(`设置操作后，原操作「${describe(timing[original])}」改为短按。`, `Assign an action to move “${describe(timing[original])}” to Tap.`)
    return
  }
  el('phaseHelp').textContent = {
    press: t('按下立即触发一次。添加长按或双击后，原操作改为短按。', 'Fires once on press. Adding Hold or Double tap moves this action to Tap.'),
    release: t('松开主键时触发一次。', 'Fires once when the main key is released.'),
    repeat: t('按下立即触发，按住按系统速度重复。', 'Fires immediately and repeats at the system rate.'),
    tap: t(`按住不足 ${holdMs} 毫秒，松开时触发。`, `Release before ${holdMs} ms to trigger.`),
    hold: t(`按住满 ${holdMs} 毫秒触发一次，不触发短按。`, `Fires once after ${holdMs} ms instead of Tap.`),
    holdRepeat: t(`按住满 ${holdMs} 毫秒开始连续触发，松开主键即停，不触发短按。`, `Repeats after ${holdMs} ms instead of Tap. Release the main key to stop.`),
    double: t(`第一次松开后 ${doubleMs} 毫秒内再短按一次。`, `Tap again within ${doubleMs} ms of release.`)
  }[current] + ((timing.double || current === 'double') && (timing.tap || current === 'tap')
    ? t(` 短按会等待 ${doubleMs} 毫秒。`, ` Tap waits ${doubleMs} ms.`) : '')
}
/** Load one selection without modifying its action. */
function inspect() {
  el('config').hidden = page === 'system'
  if (page === 'system') {
    el('remove').hidden = true
    renderSelection(actionAt(selected))
    return
  }
  if (!phase) phase = Object.keys(slots(actionAt(selected)))[0] || ''
  renderTiming()
  /** Only edit the selected portion of a multi-action binding. */
  const action = selectedAction() || ''
  renderSelection(action)
  el('remove').hidden = !action
  /** Action section and target. */
  const [kind, value] = typeof action === 'object' ? [action.source === 'custom' ? 'custom' : 'operation'] : action.split(':')
  showKind(kind === 'cycle' ? 'app' : kind || 'send')
  setTarget(kind === 'send' ? value : '')
  el('appAction').value = kind === 'app' || kind === 'cycle' ? action : ''
  el('navigation').value = kind === 'nav' ? action : ''
}
/** Consume an operation exactly once; switching layers before choosing a key does not apply it. */
function assignOperation() {
  /** Snapshot detached from the favorite and parameter form. */
  const action = pending
  if (typeof action === 'string') {
    /** Protect existing custom shortcuts, including the one that caused the migration. */
    const id = trigger()
    /** A generic destination might already be completely occupied by side-specific bindings. */
    const occupied = Object.keys(draft.bindings).some(key => generic(key) === generic(id) && (key === id || id === generic(id)))
    if (generic(id) === action.slice(5) || occupied || lookup(draft.bindings, id)) {
      selected = ''
      render(['此组合已有自定义绑定，请选择其他键位。', 'This shortcut already has a custom action. Choose another key.'])
      return
    }
    setIgnored(action.slice(5), false)
    filter = 'migrated'
  }
  pending = null
  stage(action)
  if (typeof action === 'string') location.hash = 'migrations'
}
/** @param {string|object} action Complete new action, or empty to remove it. */
function stage(action) {
  /** Action-first assignments edit the first slot rather than erasing companions. */
  const timing = { ...slots(actionAt(selected)) }
  phase ||= Object.keys(timing)[0] || defaultPhase(action)
  if (action) {
    if (gestures.includes(phase)) {
      for (const key of ['press', 'repeat', 'release']) {
        if (!timing[key]) continue
        timing.tap = timing[key]
        delete timing[key]
      }
    }
    timing[phase] = action
  } else {
    delete timing[phase]
    phase = ''
  }
  /** Replace, never mutate, the applied operation or another slot. */
  const binding = pack(timing)
  if (binding) draft.bindings[trigger()] = binding
  else delete draft.bindings[trigger()]
  render()
  inspect()
}
/** @param {string} id Target chord. */
function destination(id) {
  /** Match a single system shortcut rather than resending into user mappings. */
  const match = lookup(system, id)
  return `${pretty(id)} → ` + (match ? t('系统 · ', 'System · ') + system[match] : t('前台应用', 'Active app'))
}
/** Only a complete target becomes a draft binding. */
function send() {
  /** Target key. */
  const key = el('mainKey').value
  if (!key) { routeTarget = null; renderRoute(); return }
  stage('send:' + chord(Array.from(targets.values(), select => select.value).filter(Boolean), key))
}
/** Recompute rather than replaying editing history. */
function review() {
  /** Current net changes. */
  const pending = draftChanges()
  if (!pending.length) { el('review').close(); return }
  el('reviewHeading').textContent = t(`应用 ${pending.length} 项更改？`, `Apply ${pending.length} ${pending.length === 1 ? 'change' : 'changes'}?`)
  el('importWarning').hidden = !beforeImport
  el('cancel').textContent = beforeImport ? t('取消导入', 'Cancel import') : t('继续编辑', 'Keep editing')
  /** Reuse rows so a language change leaves dialog focus and scroll intact. */
  const diff = el('diff')
  while (diff.childElementCount > pending.length) diff.lastElementChild.remove()
  pending.forEach((change, index) => {
    /** Review row. */
    let line = diff.children[index]
    if (!line) {
      line = node('div', '', 'flex items-center justify-between gap-3')
      line.append(node('span'), node('button', '', 'link shrink-0'))
      diff.append(line)
    }
    line.firstElementChild.textContent = change.text
    /** Restore just this item. */
    const undo = line.lastElementChild
    undo.hidden = !!beforeImport
    undo.textContent = t('撤回', 'Undo')
    undo.onclick = () => { change.undo(); selected = ''; render(); review() }
  })
  el('scope').textContent = live
    ? t('将保存到本机并立即重载 Hyprland。绑定的命令只在按键时运行。', 'Save on this computer and reload Hyprland. Commands run only on keypress.')
    : t('只更新本页的试按配置，不修改系统。刷新后重置。', 'Only the simulator changes. Reloading resets the bindings.')
  if (live && Object.keys(draft.bindings).some(id => id.startsWith('CapsLock+'))) {
    el('scope').textContent += t(' Caps 将用作修饰键，不再切换大小写。', ' Caps will be a modifier, not a lock key.')
  }
  /** Show only newly covered actions, not unrelated reminders on every save. */
  const covered = [...conflicts.values()].filter(row => row.overrides.some(id => !applied.bindings[id]))
  el('reviewCoverage').hidden = !covered.length
  el('reviewCoverage').textContent = t('自定义优先，将覆盖：', 'Your shortcuts take priority over: ')
    + covered.map(row => `${pretty(row.id)} · ${system[row.id]}`).join('；')
  el('applyError').hidden = true
  if (!el('review').open) el('review').showModal()
}
/** Keep window choices stable even after focus changes. */
function windows() {
  /** Example windows, by stable ID. */
  const select = el('windows')
  for (let i = select.length; i < desktop.windows.length; i++) {
    /** Window identity does not change with language or focus. */
    const title = `${desktop.windows[i]} #${i + 1} · `
    option(select, String(i), title + `工作区 ${i % 3 + 1}`, title + `Workspace ${i % 3 + 1}`)
  }
  select.value = String(desktop.history[0])
}
/** @param {() => string} format Describe a completed test without repeating its effects. */
function showResult(format) {
  testResult = format
  el('result').textContent = format()
}
/** @param {string|number} code Physical code or pointer ID. @param {boolean} cancel Discard interrupted gestures. */
function releaseKey(code, cancel = false) {
  /** A modifier may have gone up before this event. */
  const id = pressed.get(code)
  if (!id) return
  pressed.delete(code)
  if (cancel) preview.cancel(id)
  else preview.up(id)
}
/** Release all input without dispatching on window or tab changes. */
function clearInput() {
  held.clear()
  pressed.clear()
  preview.reset()
}
/** @param {string} id Logical chord. @param {string|object} action Selected operation. @param {string} when Fired phase. */
function simulate(id, action, when) {
  /** A missing slot must never fall through to an overridden system action. */
  const timed = applied.bindings[lookup(applied.bindings, id)]?.timing
  /** Recompute localized labels when switching languages. */
  const source = () => pretty(id) + (timed ? ` · ${phaseName(when)}` : '')
  if (typeof action === 'object') {
    showResult(() => `${source()} → ${t('仅预览', 'Preview only')} · ${describeBinding(action)}`)
    return
  }
  /** Action kind and target. */
  const [type, value] = (action || '').split(':')
  /** @type {() => string} Pure formatter for the resulting dispatch. */
  let outcome
  if (type === 'app' || type === 'cycle') {
    desktop.run(action)
    outcome = desktop.result
    windows()
  } else if (type === 'nav' || (type === 'send' && /^(Shift(Left|Right)?\+)?(Arrow\w+|Home|End)$/.test(value))) {
    /** Current selection direction. */
    const back = text.selectionDirection === 'backward'
    /** New fixed and moving endpoints. */
    const [anchor, cursor] = move(text.value, back ? text.selectionEnd : text.selectionStart, back ? text.selectionStart : text.selectionEnd, value)
    text.focus({ preventScroll: true })
    text.setSelectionRange(Math.min(anchor, cursor), Math.max(anchor, cursor), cursor < anchor ? 'backward' : 'forward')
    /** Display the moving endpoint even when the selection is collapsed. */
    const line = text.value.slice(0, cursor).split('\n').length
    /** Columns are one-based. */
    const column = cursor - text.value.lastIndexOf('\n', cursor - 1)
    /** Snapshot of the selection at the time of the keypress. */
    const size = Math.abs(cursor - anchor)
    outcome = () => `${pretty(value)} · ` + t(`第 ${line} 行，第 ${column} 列`, `Line ${line}, column ${column}`)
      + (size ? t(` · 选中 ${size} 字符`, ` · ${size} ${size === 1 ? 'character' : 'characters'} selected`) : '')
  } else if (type === 'send') outcome = () => destination(value)
  else outcome = () => (!timed && system[lookup(system, id)]) || t('无绑定', 'Unbound')
  showResult(() => `${source()} → ${outcome()}`)
}
/** Translate an active recording without resetting held modifiers. */
function renderRecorder() {
  el('prompt').textContent = recording === 'target' ? t('录制目标组合键', 'Record target shortcut') : t('录制触发键', 'Record trigger')
  el('heard').textContent = heard ? pretty(heard) : t('等待输入…', 'Waiting for input…')
}
/** @param {'trigger'|'target'} mode Which chord to capture. */
function record(mode) {
  recording = mode
  held.clear()
  heard = ''
  renderRecorder()
  el('recorder').showModal()
}
/** @param {KeyboardEvent} event Non-global recording or sandbox input. */
function keyboard(event) {
  if (event.isComposing) return
  if (first !== null && event.key === 'Escape') {
    event.preventDefault()
    first = null
    render()
    el('swap').focus()
    return
  }
  if (!recording && (page !== 'test' || event.target !== text)) return
  if (event.code === 'Tab' && (!held.size || event.shiftKey)) return
  if (event.code === 'Escape' && recording && !held.size) return
  /** Targets use their literal value. Physical inputs are mapped once. */
  const key = recording === 'target' ? event.code : logical(event.code)
  if (!family(key) && !mainKeys.includes(key)) return
  event.preventDefault()
  if (family(key)) {
    held.add(event.code)
    if (recording) {
      heard = Array.from(held, code => recording === 'target' ? code : logical(code)).join('+')
      el('heard').textContent = pretty(heard)
    }
    return
  }
  /** Physical modifiers still pressed. */
  const mods = Array.from(held, code => recording === 'target' ? code : logical(code))
  /** Full input chord. */
  const id = chord(mods, key)
  if (!recording) {
    if (event.repeat && !pressed.has(event.code)) return
    /** Keep using the modifiers heard on the first keydown. */
    const input = pressed.get(event.code) || id
    pressed.set(event.code, input)
    preview.down(input, applied.bindings[lookup(applied.bindings, input)])
    return
  }
  /** Capture intent before close clears recording state. */
  const mode = recording
  recording = null
  held.clear()
  el('recorder').close()
  if (mode === 'target') stage('send:' + id)
  else {
    layers.edit = mods
    selected = key
    phase = ''
    if (pending) { assignOperation(); return }
    render()
    inspect()
    el('inspector').scrollIntoView({ block: 'nearest' })
  }
}
/** Hash navigation leaves the draft intact and drops transient selection. */
function navigate() {
  page = location.hash === '#system' ? 'system' : location.hash === '#test' ? 'test' : 'edit'
  selected = ''
  first = null
  clearInput()
  if (!picking) phase = ''
  el('recorder').close()
  el('review').close()
  /** Hash routing keeps the keyboard inert while an operation is being prepared. */
  const browsing = location.hash === '#library'
  /** Migration actions return through the same keyboard assignment flow as the library. */
  const migrating = location.hash === '#migrations'
  el('keyboardPage').hidden = browsing || migrating
  el('library').hidden = !browsing
  el('migrations').hidden = !migrating
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + (browsing || migrating ? location.hash.slice(1) : page)) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  window.scrollTo(0, 0)
  if (browsing) {
    pending = null
    library.open(request)
    request = undefined
    return
  }
  if (migrating) {
    pending = null
    picking = ''
    render()
    return
  }
  if (page === 'edit') selected = picking
  else pending = null
  picking = ''
  if (selected && pending) assignOperation()
  else {
    render()
    if (selected) inspect()
  }
  if (selected) el('inspector').scrollIntoView({ block: 'nearest' })
}

/** Edit a bound copy rather than the favorite it came from. */
el('modifyAction').onclick = () => browse(false, selectedAction())
/** Cancel operation-first picking without modifying the draft. */
el('discardAction').onclick = () => {
  if (typeof pending === 'string') location.hash = 'migrations'
  pending = null
  render()
}
el('backToKey').onclick = () => { location.hash = 'edit' }
/** Enter or exit pairing without touching bindings. */
el('swap').onclick = () => { selected = ''; first = first === null ? '' : null; render() }
/** Hide details and leave staged changes intact. */
el('close').onclick = () => { selected = ''; render() }
/** Explicitly remove the selected mapping. */
el('remove').onclick = () => stage('')
el('apply').onclick = review
el('migrationApply').onclick = review
for (const button of el('migrationFilters').children) {
  /** Keep the queue in place while changing the filter. */
  button.onclick = () => { filter = button.dataset.filter; render() }
}
/** Only portable fields travel between desktops. Drop orphaned reminders just like Apply. */
function portableDraft() {
  return { ...draft, ignored: draft.ignored.filter(id => conflicts.has(id)) }
}
/** Offer a local download, including uncommitted edits if the button says Export draft. */
el('exportConfig').onclick = () => {
  /** Use a blob rather than putting commands or filenames into a URL query string. */
  const link = document.createElement('a')
  link.download = 'omarchy-keymap.json'
  link.href = URL.createObjectURL(new Blob([encodeConfig(portableDraft())], { type: 'application/json' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
/** File selection alone never changes the desktop. */
el('importConfig').onclick = () => el('configFile').click()
/** Close the preview on Cancel, Escape or navigation without losing an existing draft. */
function restoreDraft() {
  if (!beforeImport) return
  draft = beforeImport
  beforeImport = null
  render()
}
el('configFile').onchange = async event => {
  /** Allow the same file to be selected again after cancellation or correction. */
  const file = event.target.files[0]
  event.target.value = ''
  if (!file) return
  /** Keep a rejected or partially read file away from the working copy. */
  let candidate
  try {
    if (file.size > 4 * 1024 * 1024) throw new Error(t('配置文件不能超过 4 MB。', 'Settings files must be under 4 MB.'))
    candidate = decodeConfig(await file.text())
  } catch (error) {
    render([`导入失败：${error.message}`, `Import failed: ${error.message}`])
    return
  }
  if (page !== 'edit' || el('keyboardPage').hidden || el('review').open || pending || first !== null) return
  beforeImport = draft
  draft = candidate
  selected = ''
  render()
  if (!draftChanges().length) {
    restoreDraft()
    render(['文件与已应用的键位相同，未替换草稿。', 'File matches the applied settings. Draft unchanged.'])
    return
  }
  review()
}
/** Return to the current draft. */
el('cancel').onclick = () => el('review').close()
el('review').onclose = restoreDraft
/** Publish exactly the reviewed snapshot, only after Hyprland acknowledges it. */
el('confirm').onclick = async () => {
  /** Do not let later edits affect an in-flight request. */
  const next = copySettings(portableDraft())
  if (live) {
    /** Lock review controls until the server finishes the transaction. */
    const dialog = el('review')
    dialog.inert = true
    dialog.oncancel = event => event.preventDefault()
    try {
      loaded.revision = (await settings({ ...next, revision: loaded.revision })).revision
    } catch (error) {
      el('applyError').textContent = error.message
      el('applyError').hidden = false
      return
    } finally {
      dialog.inert = false
      dialog.oncancel = null
    }
  }
  beforeImport = null
  applied = next
  draft.ignored = [...next.ignored]
  el('review').close()
  selected = ''
  showResult(() => t('配置已更新，点击键帽试按。', 'Settings updated. Click a key to test it.'))
  render(live ? ['已保存，Hyprland 键位已生效。', 'Saved and applied to Hyprland.'] :
    ['已应用到模拟桌面。打开「试按」体验更改。', 'Applied to the simulated desktop. Open “Try keys” to test your changes.'])
}
/** Manually focus a sample window before trying a shortcut. */
el('windows').onchange = () => {
  /** Stable title of the window chosen by the user. */
  const title = desktop.focus(Number(el('windows').value))
  showResult(() => title)
}
/** Capture physical input after remapping. */
el('recordTrigger').onclick = () => record('trigger')
/** Capture output literally. */
el('recordTarget').onclick = () => record('target')
/** Abort capture without changing the draft. */
el('stop').onclick = () => el('recorder').close()
/** Drop transient modifier state on every dismissal path. */
el('recorder').onclose = () => { recording = null; held.clear() }
window.addEventListener('keydown', keyboard)
window.addEventListener('keyup', event => { held.delete(event.code); releaseKey(event.code) })
window.addEventListener('blur', clearInput)
window.addEventListener('hashchange', navigate)
/** Always distinguish the real desktop from the simulator. */
function environment() {
  el('environment').textContent = live ? t('本机 · Hyprland', 'Local · Hyprland') : t('交互原型 · 刷新重置绑定', 'Prototype · Bindings reset on reload')
}
environment()
/** Relabel the current view without navigating, staging a change or reloading the inspector. */
window.addEventListener('keymap:language', () => {
  environment()
  for (const { item, zh, en } of choices) item.text = t(zh, en)
  el('result').textContent = testResult()
  if (!el('library').hidden) return
  render(notice)
  if (selected) {
    renderSelection(page === 'system' ? actionAt(selected) : selectedAction() || '')
    if (page === 'edit') { renderTiming(); renderRoute() }
  }
  if (recording) renderRecorder()
  if (el('review').open) review()
})
buildBoard()
buildActions()
windows()
el('result').textContent = testResult()
text.setSelectionRange(19, 19)
navigate()
