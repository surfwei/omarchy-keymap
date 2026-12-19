import { test, expect } from 'bun:test'
import { resolve, inbox } from './shortcuts.js'
import { changes, lookup } from './keymap.js'
import { pack, slots } from './timing.js'

/** The original action may be a group of system callbacks. */
const system = { 'Alt+Tab': 'Next window', 'Meta+KeyW': 'Close window', 'Meta+Shift+KeyF': 'Files' }

/** Identify the operation dispatched by the compositor for each input. @param {object} bindings */
function dispatch(bindings) {
  /** Compiled patterns must never fire both a fallback and a custom binding. */
  const { routes } = resolve(bindings, system)
  return id => {
    /** Matching Hyprland registrations, including inherited generic modifiers. */
    const matches = routes.filter(route => lookup({ [route.id]: true }, id))
    return matches.map(({ source, original }) => source ? bindings[source] : system[original])
  }
}

test('left override preserves the right system action, or uses the generic custom action first', () => {
  /** A user can add the sided binding before or after a generic one. */
  const left = { 'AltLeft+Tab': 'app:Foot' }
  expect(dispatch(left)('AltLeft+Tab')).toEqual(['app:Foot'])
  expect(dispatch(left)('AltRight+Tab')).toEqual(['Next window'])
  for (const bindings of [{ ...left, 'Alt+Tab': 'cycle:prev' }, { 'Alt+Tab': 'cycle:prev', ...left }]) {
    expect(dispatch(bindings)('AltLeft+Tab')).toEqual(['app:Foot'])
    expect(dispatch(bindings)('AltRight+Tab')).toEqual(['cycle:prev'])
    expect(resolve(bindings, system).conflicts.size).toBe(1)
  }
  expect(dispatch({ 'AltLeft+KeyZ': 'cycle:prev' })('AltRight+KeyZ')).toEqual([])
})

test('overlapping sided modifiers dispatch exactly one winner, as in Try keys', () => {
  /** A fully specialized shortcut wins even over two partial matches. */
  const bindings = { 'MetaLeft+Shift+KeyF': 'app:Foot', 'Meta+ShiftRight+KeyF': 'app:Files', 'MetaLeft+ShiftRight+KeyF': 'cycle:prev' }
  /** Actual compiled dispatch function. */
  const send = dispatch(bindings)
  expect(send('MetaLeft+ShiftRight+KeyF')).toEqual(['cycle:prev'])
  expect(send('MetaRight+ShiftLeft+KeyF')).toEqual(['Files'])
  expect(send('MetaRight+ShiftRight+KeyF')).toEqual(['app:Files'])
  expect(send('MetaLeft+ShiftLeft+KeyF')).toEqual(['app:Foot'])
})

test('swap alone, passthrough, ignore, reopen, migration, destination replacement and restore', () => {
  /** Physical swaps are deliberately absent from the logical resolution input. */
  const state = { swaps: { MetaLeft: 'AltLeft', AltLeft: 'MetaLeft' }, bindings: {}, ignored: [] }
  /** Recompute after each change rather than accumulating a stale queue. */
  const lists = () => inbox(resolve(state.bindings, system).conflicts, state.ignored)
  expect(lists().pending).toEqual([])
  state.bindings['AltLeft+Tab'] = 'send:Alt+Tab'
  expect(lists().pending).toEqual([])
  state.bindings['AltLeft+Tab'] = 'cycle:prev'
  state.ignored.push('Alt+Tab')
  expect(lists().ignored[0].id).toBe('Alt+Tab')
  expect(lists().pending).toEqual([])
  state.ignored = []
  expect(lists().pending[0].overrides).toEqual(['AltLeft+Tab'])
  state.bindings['Meta+KeyW'] = 'send:Alt+Tab'
  expect(lists().migrated[0].destinations).toEqual(['Meta+KeyW'])
  expect(lists().pending.map(row => row.id)).toEqual(['Meta+KeyW'])
  delete state.bindings['Meta+KeyW']
  expect(lists().pending.map(row => row.id)).toEqual(['Alt+Tab'])
  delete state.bindings['AltLeft+Tab']
  expect(lists()).toEqual({ pending: [], ignored: [], migrated: [] })
})

test('gesture migrations preserve side precedence and count each reachable destination once', () => {
  /** One destination can recover different originals without replacing the other side. */
  const bindings = {
    'Alt+Tab': 'app:Foot', 'Meta+KeyW': 'cycle:prev',
    'ControlLeft+KeyA': pack({ tap: 'send:Alt+Tab', hold: 'send:Meta+KeyW', double: 'send:Alt+Tab' })
  }
  expect(inbox(resolve(bindings, system).conflicts, []).migrated.map(row => row.destinations))
    .toEqual([['ControlLeft+KeyA'], ['ControlLeft+KeyA']])
  expect(dispatch(bindings)('ControlRight+KeyA')).toEqual([])
  expect(dispatch(bindings)('ControlLeft+KeyA')).toEqual([bindings['ControlLeft+KeyA']])
})

test('review includes timing-only changes and restores all companions on undo', () => {
  /** Applied slots must not change when the user edits only the hold. */
  const applied = { swaps: {}, bindings: { KeyA: pack({ tap: 'nav:ArrowLeft', hold: 'cycle:prev' }) } }
  /** A second selection can be retimed without affecting the tap. */
  const draft = { swaps: {}, bindings: { KeyA: pack({ tap: 'nav:ArrowLeft', double: 'cycle:prev' }) } }
  /** The label must disclose both timing changes. */
  const [change] = changes(applied, draft)
  expect(change.text).toContain('长按')
  expect(change.text).toContain('双击')
  change.undo()
  expect(draft).toEqual(applied)
  expect(slots(pack({ press: 'nav:ArrowLeft' }))).toEqual({ press: 'nav:ArrowLeft' })
  expect(slots('nav:ArrowLeft')).toEqual({ repeat: 'nav:ArrowLeft' })
})

test('a migration shadowed on both sides no longer clears the reminder', () => {
  /** A generic target can become unreachable without being deleted. */
  const bindings = { 'Alt+Tab': 'app:Foot', 'Control+KeyZ': 'send:Alt+Tab', 'ControlLeft+KeyZ': 'cycle:next', 'ControlRight+KeyZ': 'cycle:prev' }
  expect(inbox(resolve(bindings, system).conflicts, []).pending[0].id).toBe('Alt+Tab')
})
