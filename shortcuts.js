import { family, lookup } from './keymap.js'

/** Logical shortcut without side qualifiers. Swaps only change physical input. @param {string} id */
export function generic(id) {
  return id.split('+').map(key => family(key) || key).join('+')
}

/** Split only modifiers for which a binding distinguishes left from right.
 * @param {string} id Generic chord. @param {string[]} triggers User bindings for this chord. */
function variants(id, triggers) {
  /** Start with the complete generic pattern. */
  let result = [id]
  for (const mod of id.split('+').slice(0, -1)) {
    if (triggers.some(key => key.includes(mod + 'Left+') || key.includes(mod + 'Right+'))) {
      result = result.flatMap(key => [key.replace(mod, mod + 'Left'), key.replace(mod, mod + 'Right')])
    }
  }
  return result
}

/** Only a normal passthrough leaves the original behavior unchanged.
 * @param {string|object} action User operation. @param {object} system Original shortcuts. */
function target(action, system) {
  if (typeof action === 'string' && action.startsWith('send:')) return lookup(system, action.slice(5))
}

/** One partition for the compositor and editor. Each side has at most one winner;
 * sending the original shortcut elsewhere is a migration only while it is reachable.
 * @param {object} bindings Logical user bindings. @param {object} system Original shortcuts. */
export function resolve(bindings, system) {
  /** @type {{id:string,source:string|undefined,original:string}[]} */
  const routes = []
  /** @type {Map<string,{id:string,overrides:string[],destinations:string[]}>} */
  const conflicts = new Map()
  /** Each destination is counted once, even when multiple variants select it. */
  const links = new Map()
  for (const [original, triggers] of Object.entries(Object.groupBy(Object.keys(bindings), generic))) {
    /** Resolve within the group so unrelated bindings do not affect priority. */
    const group = Object.fromEntries(triggers.map(key => [key, bindings[key]]))
    /** Only effective actions displace a system shortcut. */
    let covered = false
    for (const id of variants(original, triggers)) {
      /** Sided user action, generic user action, then the original system group. */
      const source = lookup(group, id)
      if (source || system[original]) routes.push({ id, source, original })
      if (!source) continue
      /** Each gesture may migrate a different original action to the same chord. */
      const binding = bindings[source]
      if (target(binding, system) === original) continue
      if (system[original]) covered = true
      for (const action of binding.timing ? Object.values(binding.timing) : [binding]) {
        /** Only another chord can be a migration destination. */
        const to = target(action, system)
        if (!to || to === original) continue
        if (!links.has(to)) links.set(to, new Set())
        links.get(to).add(source)
      }
    }
    if (covered) {
      // Include shadowed generic overrides: removing only the sided winners could expose one again.
      conflicts.set(original, { id: original, overrides: triggers.filter(key => target(bindings[key], system) !== original), destinations: [] })
    }
  }
  for (const [id, keys] of links) {
    if (conflicts.has(id)) conflicts.get(id).destinations = [...keys]
  }
  return { routes, conflicts }
}

/** @param {Map} conflicts Resolved overrides. @param {string[]} ignored Explicit user decisions. */
export function inbox(conflicts, ignored) {
  /** Each system chord appears in exactly one view. */
  const lists = { pending: [], ignored: [], migrated: [] }
  for (const row of conflicts.values()) {
    if (row.destinations.length) lists.migrated.push(row)
    else if (ignored.includes(row.id)) lists.ignored.push(row)
    else lists.pending.push(row)
  }
  return lists
}
