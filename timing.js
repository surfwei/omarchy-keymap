import { t } from './i18n.js'

/** One set of thresholds for Hyprland and the interactive preview. */
export const holdMs = 450, doubleMs = 250
/** Only these phases can share a chord without firing a second action on press. */
export const gestures = ['tap', 'hold', 'holdRepeat', 'double']
/** Stable storage keys; labels are translated at render time. */
export const phases = {
  press: ['按下', 'Press'], tap: ['短按', 'Tap'], hold: ['长按', 'Hold'],
  holdRepeat: ['长按连发', 'Hold to repeat'], double: ['双击', 'Double tap'],
  release: ['松开', 'Release'], repeat: ['按住连发', 'Repeat']
}
/** @param {string} phase Stored phase. */
export function phaseName(phase) { return t(...phases[phase]) }
/** @param {object} timing Exclusive direct action or a nonempty set of gestures. */
export function validTiming(timing) {
  if (!timing || typeof timing !== 'object' || Array.isArray(timing)) return false
  /** Validate keys before using them in generated Lua. */
  const keys = Object.keys(timing)
  if (keys.length === 1) return Object.hasOwn(phases, keys[0])
  return keys.length > 1 && keys.every(key => gestures.includes(key)) && !(keys.includes('hold') && keys.includes('holdRepeat'))
}
/** @param {string|object} action Existing navigation bindings repeat by default. */
export function defaultPhase(action) {
  return typeof action === 'string' && action.startsWith('nav:') ? 'repeat' : 'press'
}
/** @param {object|string} binding Unwrap legacy and timed actions for editing. */
export function slots(binding) {
  return binding?.timing ?? (binding ? { [defaultPhase(binding)]: binding } : {})
}
/** Keep old bindings compact and preserve the distinction between single press and repeated navigation.
 * @param {object} timing New mapping after an edit. */
export function pack(timing) {
  /** Remaining phases, if any. */
  const keys = Object.keys(timing)
  if (!keys.length) return undefined
  if (!validTiming(timing)) throw new Error(t('触发时机不兼容', 'Incompatible triggers'))
  if (keys.length === 1 && defaultPhase(timing[keys[0]]) === keys[0]) return timing[keys[0]]
  return { timing }
}

/** Mirror the compositor gesture state per chord. Physical repeat comes from the keyboard;
 * pointer repeat uses the desktop defaults. @param {Function} emit Preview only, never run a command. */
export function previewKeys(emit) {
  /** A chord can be down, waiting for a second tap, or absent. */
  const active = new Map()
  /** @param {string} id Logical chord. */
  function cancel(id) {
    clearTimeout(active.get(id)?.timer)
    active.delete(id)
  }
  /** @param {string} id Logical chord. @param {string|object} binding Applied binding.
   * @param {boolean} pointer Synthesize repeats only for the on-screen keyboard. */
  function down(id, binding, pointer = false) {
    /** Snapshot before the modifier keys can change. */
    const timing = slots(binding)
    /** A repeated keydown must not advance a double tap. */
    const prior = active.get(id)
    if (prior && !prior.waiting) {
      if (timing.repeat) emit(id, timing.repeat, 'repeat')
      return
    }
    cancel(id)
    /** Only waiting states reach here on a second press. */
    const state = { timing, second: !!prior, held: false, waiting: false, timer: undefined }
    active.set(id, state)
    /** Delayed holds own their timer even on a physical keyboard: OS repeats start before the hold threshold. */
    function repeat() {
      /** The two repeat modes cannot share a binding. */
      const phase = timing.holdRepeat ? 'holdRepeat' : 'repeat'
      emit(id, timing[phase], phase)
      state.timer = setTimeout(repeat, 25)
    }
    if (!binding || timing.press || timing.repeat) {
      emit(id, timing.press || timing.repeat, timing.repeat ? 'repeat' : 'press')
      if (pointer && timing.repeat) state.timer = setTimeout(repeat, 250)
    } else if (!timing.release) {
      state.timer = setTimeout(() => {
        state.held = true
        if (state.second && timing.tap) emit(id, timing.tap, 'tap')
        if (timing.holdRepeat) repeat()
        else emit(id, timing.hold, 'hold')
      }, holdMs)
    }
  }
  /** @param {string} id The chord at keydown, even when modifiers were released first. */
  function up(id) {
    /** Ignore stray releases, including after a window blur. */
    const state = active.get(id)
    if (!state || state.waiting) return
    cancel(id)
    /** Pending action choices. */
    const { timing } = state
    if (state.held || timing.press || timing.repeat || !Object.keys(timing).length) return
    if (timing.release) return emit(id, timing.release, 'release')
    if (state.second) return emit(id, timing.double, 'double')
    if (!timing.double) return emit(id, timing.tap, 'tap')
    state.waiting = true
    active.set(id, state)
    state.timer = setTimeout(() => {
      active.delete(id)
      emit(id, timing.tap, 'tap')
    }, doubleMs)
  }
  return { down, up, cancel, /** Discard pending gestures on blur or navigation. */
    reset() { for (const id of active.keys()) cancel(id) }
  }
}
