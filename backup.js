import { hyprland, runCommand, shellJoin } from './commands.js'
import { t } from './i18n.js'
import { apps, arrows, chord, family, modifiers, rows } from './keymap.js'
import { validTiming } from './timing.js'

/** Physical XKB addresses are swappable; arrows, function and editing keys are logical only. */
const physical = new Set(['Backquote', ...rows.flat().map(key => key.code)])
/** Desktop keysyms not in the physical grid. */
const logical = new Set([...arrows, 'PageUp', 'PageDown', 'Home', 'End', 'Delete'])
for (let i = 1; i <= 12; i++) logical.add(`F${i}`)

/** @param {unknown} value Parsed JSON value. */
function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value Single-line display or shell data, including empty CLI operands. */
function printable(value) {
  return typeof value === 'string' && !/[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u.test(value)
}

/** @param {string} id Canonical shortcut. @param {boolean} system System inventory has no sided modifiers. */
function validChord(id, system = false) {
  if (typeof id !== 'string') return false
  /** Rebuilding catches unsorted, duplicate and conflicting modifier families. */
  const parts = id.split('+')
  /** Final symbol cannot be a modifier. */
  const key = parts.pop()
  return (logical.has(key) || (physical.has(key) && !family(key)))
    && parts.every(mod => modifiers.includes(mod) || (!system && physical.has(mod)))
    && chord(parts, key) === id
}

/** @param {object[]} values Saved library operands, with contiguous extra fields after each repeatable field. */
function validValues(values) {
  /** -1 also represents free arguments for a route without declared fields. */
  let group = -1
  for (const [i, entry] of values.entries()) {
    if (!record(entry) || Object.keys(entry).length !== 3 || !printable(entry.value) || typeof entry.extra !== 'boolean') return false
    if (entry.extra) {
      if (i !== group + 1 && !values[i - 1].extra) return false
    } else {
      if (values[0].extra) return false
      if (entry.repeatIndex === i) group = i
    }
    if (entry.repeatIndex !== group) return false
  }
  return true
}

/** Portable fields emitted by the Action library. */
const commandFields = new Set(['source', 'route', 'command', 'launch', 'mode', 'confirm', 'label', 'labelEn', 'modeLabel', 'values'])

/** @param {object} action Library snapshot. Rebuild the launch string as data, never execute it. */
function validCommand(action) {
  /** Mode and confirmation affect the exact command that will run. */
  const { source, route, command, launch, mode, confirm, label, labelEn, modeLabel, values } = action
  if (Object.keys(action).some(key => !commandFields.has(key)) || !Array.isArray(values)
    || !printable(label) || !label.trim() || (labelEn !== undefined && !printable(labelEn))
    || (modeLabel !== undefined && !printable(modeLabel)) || !printable(command) || !printable(route)
    || typeof mode !== 'string' || typeof confirm !== 'boolean') return false
  try {
    if (runCommand(command, mode, confirm) !== launch) return false
  } catch (error) {
    if (error instanceof TypeError) return false
    throw error
  }
  if (source === 'cli') {
    if (!/^omarchy(?: [^-\s]\S*)+$/.test(route) || !validValues(values)) return false
    /** The live catalog can extend the route with a subcommand or extra arguments. */
    const prefix = shellJoin(route.split(' '))
    return command === prefix || command.startsWith(prefix + ' ')
  }
  if (values.length) return false
  if (source === 'custom') return route === 'custom'
  if (command !== route || mode !== 'direct' || confirm) return false
  if (source === 'hypr') return hyprland.some(item => item.command === command)
  return source === 'media' && /^omarchy shell media (previous|playPause|next|pause|play)$/.test(command)
}

/** @param {string|object} action One operation, never another timing group. */
function validAction(action) {
  if (typeof action !== 'string') return record(action) && validCommand(action)
  if (action === 'cycle:prev' || action === 'cycle:next') return true
  if (action.startsWith('app:')) return apps.includes(action.slice(4))
  if (action.startsWith('send:')) return validChord(action.slice(5))
  return action.startsWith('nav:') && validChord(action.slice(4))
}

/** @param {string|object} binding Legacy operation or explicit timing group. */
function validBinding(binding) {
  if (!record(binding) || !Object.hasOwn(binding, 'timing')) return validAction(binding)
  return Object.keys(binding).length === 1 && record(binding.timing) && validTiming(binding.timing)
    && Object.values(binding.timing).every(validAction)
}

/** JSON.parse silently keeps the last duplicate. Scan only validated JSON, skipping quoted values
 * so a shell snippet containing braces or colons can't masquerade as a member.
 * @param {string} text Syntactically valid JSON. */
function rejectDuplicates(text) {
  /** One set per open JSON object; arrays have no member names. */
  const stack = []
  for (const [token] of text.matchAll(/[{}]|"(?:[^"\\]|\\.)*"\s*:?/g)) {
    if (token === '{') stack.push(new Set())
    else if (token === '}') stack.pop()
    else if (token.endsWith(':')) {
      /** Escaped and literal spellings identify the same key. */
      const key = JSON.parse(token.slice(0, -1))
      /** Current object's own keys. */
      const keys = stack.at(-1)
      if (keys.has(key)) throw new Error(t('备份中有重复的字段或快捷键。', 'Duplicate field or shortcut in backup.'))
      keys.add(key)
    }
  }
}

/** @param {{swaps:object,bindings:object,ignored?:string[]}} state Export only portable editor data. */
export function encodeConfig({ swaps, bindings, ignored = [] }) {
  return JSON.stringify({ version: 1, swaps, bindings, ignored }, null, 2)
}

/** @param {string} text Untrusted backup. @returns {{swaps:object,bindings:object,ignored:string[]}} */
export function decodeConfig(text) {
  /** No host state is read or merged while validating a backup. */
  let data
  try {
    data = JSON.parse(text)
  } catch (cause) {
    throw new Error(t('备份不是有效的 JSON。', 'Backup is not valid JSON.'), { cause })
  }
  if (typeof text !== 'string' || !record(data) || data.version !== 1) throw new Error(t('不支持此备份版本。', 'Unsupported backup version.'))
  /** Require the complete snapshot, never silently clear missing sections. */
  const { swaps, bindings, ignored } = data
  if (Object.keys(data).length !== 4 || !record(swaps) || !record(bindings) || !Array.isArray(ignored)) {
    throw new Error(t('备份格式无效。', 'Invalid backup structure.'))
  }
  rejectDuplicates(text)
  for (const [a, b] of Object.entries(swaps)) {
    if (!physical.has(a) || !physical.has(b) || a === b || swaps[b] !== a) {
      throw new Error(t('键位交换必须成对。', 'Key swaps must be distinct, reciprocal pairs.'))
    }
  }
  for (const [id, binding] of Object.entries(bindings)) {
    if (!validChord(id)) throw new Error(t('备份中有无效的快捷键。', 'Invalid shortcut in backup.'))
    if (!validBinding(binding)) throw new Error(t(`${id} 的操作或触发时机无效。`, `Invalid action or timing for ${id}.`))
  }
  if (ignored.some(id => !validChord(id, true)) || new Set(ignored).size !== ignored.length) {
    throw new Error(t('忽略记录无效或重复。', 'Invalid or duplicate ignored shortcut.'))
  }
  return { swaps, bindings, ignored }
}
