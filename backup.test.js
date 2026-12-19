import { test, expect } from 'bun:test'
import { encodeConfig, decodeConfig } from './backup.js'
import { hyprland, runCommand } from './commands.js'
import { initial } from './keymap.js'

/** A complete, empty backup, for isolating invalid sections. */
const empty = { version: 1, swaps: {}, bindings: {}, ignored: [] }
/** @param {object} overrides Sections under test. */
function reject(overrides) {
  expect(() => decodeConfig(JSON.stringify({ ...empty, ...overrides }))).toThrow(Error)
}

/** A user command with shell quoting, JSON punctuation and a confirmation wrapper. */
const command = `printf '%s' '{"key":"\\\\","v":1}'`
/** Snapshot with a custom label (no translated default). */
const custom = {
  source: 'custom', route: 'custom', command, mode: 'hold', confirm: true, label: '打印',
  launch: runCommand(command, 'hold', true), modeLabel: '每次触发需终端确认', values: []
}

/** @param {string} source Operation family. @param {string} command Fixed library command. */
function fixed(source, command) {
  return { source, route: command, command, launch: command, label: '操作', labelEn: 'Action', mode: 'direct', confirm: false, values: [] }
}

test('portable backup keeps key pairs, fallback and sided shortcuts, timings and original commands only', () => {
  /** All supported timing families alongside implicit navigation repeat. */
  const state = {
    swaps: { Backquote: 'CapsLock', CapsLock: 'Backquote', KeyA: 'MetaRight', MetaRight: 'KeyA' },
    bindings: {
      ...initial().bindings, 'Alt+Tab': 'cycle:next', 'AltLeft+Tab': 'cycle:prev',
      'MetaRight+Control+ShiftLeft+F12': { timing: { tap: 'send:AltRight+PageUp', hold: custom, double: 'app:BrowserOS Neo' } },
      Delete: { timing: { press: 'nav:End' } }, PageDown: { timing: { repeat: 'send:Shift+Home' } },
      ArrowUp: { timing: { release: fixed('media', 'omarchy shell media playPause') } },
      F1: fixed('hypr', hyprland[0].command),
      'CapsLock+KeyD': { timing: { tap: 'send:Backspace', holdRepeat: 'send:Backspace', double: 'send:Delete' } }
    },
    ignored: ['Alt+Tab']
  }
  /** Host-specific metadata must not travel to another machine. */
  const text = encodeConfig({ ...state, revision: 'r1', token: 'private', system: { KeyQ: 'Close' }, editRevisions: ['old'] })
  expect(JSON.parse(text)).toEqual({ version: 1, ...state })
  expect(decodeConfig(text)).toEqual(state)
  expect(decodeConfig(encodeConfig(initial()))).toEqual({ ...initial(), ignored: [] })
})

test('CLI snapshot retains repeated and empty argument values in order', () => {
  /** An added argument follows its original field and preserves spaces. */
  const cli = {
    ...fixed('cli', `omarchy pkg add one 'two words'`), route: 'omarchy pkg add',
    values: [{ value: '', extra: false, repeatIndex: -1 }, { value: 'one', extra: false, repeatIndex: 1 },
      { value: 'two words', extra: true, repeatIndex: 1 }]
  }
  expect(decodeConfig(encodeConfig({ swaps: {}, bindings: { Space: cli } })).bindings.Space).toEqual(cli)
  for (const entry of [null, 'one', { value: [], extra: false, repeatIndex: -1 }, { value: 'one', extra: 'no', repeatIndex: -1 },
    { value: '\u0000', extra: false, repeatIndex: 0 }, { value: 'one', extra: true, repeatIndex: 0 },
    { value: 'one', extra: false, repeatIndex: 1 }, { value: 'one', extra: false, repeatIndex: -2 }]) {
    reject({ bindings: { Space: { ...cli, values: [entry] } } })
  }
})

test('rejects partial, malformed, unknown-version and ambiguous JSON including escaped duplicates', () => {
  for (const text of ['{', 'null', '[]', '{"version":1,"swaps":{},"bindings":{}}',
    '{"version":2,"version":1,"swaps":{},"bindings":{},"ignored":[]}',
    '{"version":1,"swaps":{},"bindings":{"KeyA":"cycle:prev","Key\\u0041":"cycle:next"},"ignored":[]}',
    '{"version":1,"swaps":{},"bindings":{"__proto__":"cycle:next"},"ignored":[]}']) {
    expect(() => decodeConfig(text)).toThrow(Error)
  }
  for (const fields of [{ version: '1' }, { version: 2 }, { system: {} }, { swaps: [] }, { bindings: null }, { ignored: {} },
    { ignored: ['AltLeft+Tab'] }, { ignored: ['F1', 'F1'] }, { ignored: ['constructor'] }]) reject(fields)
})

test('rejects nonphysical, overlapping and broken pairs, invalid chords and malformed targets', () => {
  for (const swaps of [{ KeyA: 'KeyA' }, { KeyA: 'KeyB' }, { KeyA: 'KeyB', KeyB: 'KeyA', KeyC: 'KeyB' },
    { F1: 'KeyB', KeyB: 'F1' }, { Alt: 'Space', Space: 'Alt' }]) reject({ swaps })
  for (const id of ['constructor', 'prototype', '__proto__', 'F13', 'ShiftLeft', 'CapsLockRight+KeyA', 'Meta++KeyA',
    'Shift+Meta+KeyA', 'Alt+AltRight+KeyA', 'ControlLeft+ControlRight+KeyA', 'KeyA+KeyB', 'Meta+KeyA\n']) {
    reject({ bindings: { [id]: 'app:Foot' } })
    reject({ bindings: { KeyB: `send:${id}` } })
  }
  for (const action of ['app:Other', 'cycle:other', 'app:Foot:extra', 'nav:Alt', 'send:KeyA:KeyB', null, [], {}]) {
    reject({ bindings: { KeyB: action } })
  }
})

test('rejects ambiguous or nested timings, tampered launch and unsafe preview data in any slot', () => {
  /** A legitimate operation, invalid as another slot group. */
  const timed = { timing: { tap: 'app:Files' } }
  for (const timing of [null, [], {}, { tap: timed }, { hold: null }, { triple: 'app:Foot' }, { constructor: 'app:Foot' },
    { hold: 'cycle:prev', holdRepeat: 'cycle:next' }, { repeat: 'cycle:prev', holdRepeat: 'cycle:next' },
    { press: 'app:Foot', release: 'app:Files' }, { tap: 'cycle:prev', repeat: 'cycle:next' }]) {
    reject({ bindings: { Space: { timing } } })
  }
  for (const fields of [{ launch: 'different' }, { command: 'different' }, { mode: 'other' }, { confirm: 'true' },
    { label: 'a\rb' }, { labelEn: 'a\u202eb' }, { route: 'custom\n' }, { values: [null] }, { source: 'unknown' },
    { timing: timed.timing }, { ['__proto__']: {} }, { command: 'x\u0000y', launch: 'x\u0000y', mode: 'direct', confirm: false }]) {
    reject({ bindings: { Space: { timing: { double: { ...custom, ...fields } } } } })
  }
})
