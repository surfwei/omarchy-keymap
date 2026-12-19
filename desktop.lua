-- Capture real default actions, including Lua callbacks that cannot be replayed
-- from hyprctl's bind descriptions. Only intercept the default submap during load.
local dir = os.getenv('HOME') .. '/.config/omarchy-keymap/'
local bind, unbind, submap = hl.bind, hl.unbind, hl.define_submap
local defaults = {}
hl.bind = function(keys, action, opts)
  opts = opts or {}
  if not (opts.release or opts.long_press or opts.mouse or opts.device or opts.drag or opts.click) then
    local group = defaults[keys] or {}
    group[#group + 1] = { action = action, label = opts.description or keys, options = opts }
    defaults[keys] = group
  end
  return bind(keys, action, opts)
end
hl.unbind = function(keys, ...)
  defaults[keys] = nil
  return unbind(keys, ...)
end
hl.define_submap = function(name, callback, ...)
  return submap(name, function(...)
    local outer_bind, outer_unbind = hl.bind, hl.unbind
    hl.bind, hl.unbind = bind, unbind
    local result = table.pack(pcall(callback, ...))
    hl.bind, hl.unbind = outer_bind, outer_unbind
    if not result[1] then error(result[2]) end
    return table.unpack(result, 2, result.n)
  end, ...)
end

local apps = {
  Foot = { 'foot', 'foot' }, Files = { 'org.gnome.Nautilus', 'org.gnome.nautilus' },
  Code = { 'code', 'code' }, BrowserOS = { 'browseros', 'browseros' },
  ['BrowserOS Neo'] = { 'browseros-neo', 'browseros-neo' },
}
local function identity(w)
  local class = (w.class ~= '' and w.class or w.initial_class):lower()
  if class == 'chromium-browser' or class == 'browserclaw' then
    local file = io.open('/proc/' .. w.pid .. '/comm', 'r')
    if file then
      local comm = file:read('l')
      file:close()
      if comm == 'browserclaw' then return 'browseros-neo' end
      if comm == 'browseros' then return 'browseros' end
    end
  end
  return class
end
local function focus(w)
  hl.dispatch(hl.dsp.focus({window = 'address:' .. w.address}))
end
local function launch(name)
  local app = apps[name]
  local best, rank = nil, math.huge
  for _, w in ipairs(hl.get_windows({mapped = true})) do
    if identity(w) == app[2] then
      if w.active then return end
      local r = w.focus_history_id
      if r < 0 then r = math.huge end
      if not best or r < rank then best, rank = w, r end
    end
  end
  if best then focus(best) else hl.exec_cmd('gtk-launch -- ' .. app[1] .. '.desktop') end
end
local function cycle(step)
  local active = hl.get_active_window()
  if not active then return end
  local id, group = identity(active), {}
  if id == '' then return end
  for _, w in ipairs(hl.get_windows({mapped = true})) do
    if identity(w) == id then group[#group + 1] = w end
  end
  if #group < 2 then return end
  table.sort(group, function(a, b) return a.stable_id < b.stable_id end)
  for i, w in ipairs(group) do
    if w.address == active.address then return focus(group[(i - 1 + step) % #group + 1]) end
  end
end
local function run(action)
  if type(action) == 'function' then action() else hl.dispatch(action) end
end
local function handler(row, keys, options)
  if row.command then return hl.dsp.exec_cmd(row.command) end
  if row.app then return function() launch(row.app) end end
  if row.step then return function() cycle(row.step) end end
  if row.target then
    local group = assert(defaults[row.target], 'Missing system shortcut: ' .. row.target)
    return function()
      for _, entry in ipairs(group) do run(entry.action) end
    end
  end
  -- send_key_state targets the client, bypassing Wayland's input-method grab.
  -- Use the seat for plain Caps-layer backspace so the IME edits its preedit
  -- first. Extra physical modifiers would merge into a virtual keyboard event.
  if row.key == 'BackSpace' and row.mods == '' and keys:match('^MOD3 %+ %S+$') then
    -- Consume the trigger without swallowing the first key during a hold.
    options.auto_consuming = true
    return hl.dsp.exec_cmd('"$HOME/.local/share/omarchy-keymap/keymap-bksp"')
  end
  return function()
    for _, state in ipairs({'down', 'up'}) do
      hl.dispatch(hl.dsp.send_key_state({mods = row.mods, key = row.key, state = state}))
    end
  end
end

local function bind_action(row)
  local timing = row.timing
  local options = {description = row.label}
  -- A user's own Backspace binding must not capture our output recursively.
  if row.keys:match('BackSpace$') then
    options.device = {inclusive = false, list = {'hl-virtual-keyboard-keymap-bksp'}}
  end
  if not timing or timing.press or timing['repeat'] then
    local direct = timing and (timing.press or timing['repeat']) or row
    options.repeating = row.repeatable or (timing and timing['repeat'] ~= nil)
    local action = handler(direct, row.keys, options)
    return bind(row.keys, action, options)
  end

  local actions = {}
  for phase, action in pairs(timing) do actions[phase] = handler(action, row.keys, options) end

  -- Each chord owns its state. A newer press or release invalidates old
  -- one-shots, even if the chord has since returned to the same state.
  local state, serial = nil, 0
  -- One reusable timer per repeating chord, enabled only after a confirmed hold.
  local repeater
  local function start_repeat()
    if not repeater then
      local hz = hl.get_config('input.repeat_rate')
      if not hz or hz <= 0 then return end
      repeater = hl.timer(function()
        if state == 'held' then run(actions.holdRepeat) end
      end, {type = 'repeat', timeout = math.max(1, math.floor(1000 / hz + 0.5))})
    else
      repeater:set_enabled(true)
    end
  end
  local function press()
    if state and state ~= 'waiting' then return end
    local second = state == 'waiting'
    state = second and 'second' or 'down'
    if actions.release then return end

    serial = serial + 1
    local id = serial
    hl.timer(function()
      if id ~= serial then return end
      state = 'held'
      if second and actions.tap then run(actions.tap) end
      if actions.holdRepeat then
        run(actions.holdRepeat)
        start_repeat()
      elseif actions.hold then
        run(actions.hold)
      end
    end, {type = 'oneshot', timeout = row.holdMs})
  end

  local function release()
    if not state or state == 'waiting' then return end
    local previous = state
    state = nil
    serial = serial + 1
    if previous == 'held' then
      if repeater then repeater:set_enabled(false) end
      return
    end
    if actions.release then return run(actions.release) end
    if previous == 'second' then return run(actions.double) end
    if not actions.double then
      if actions.tap then run(actions.tap) end
      return
    end

    state = 'waiting'
    local id = serial
    hl.timer(function()
      if id ~= serial then return end
      state = nil
      if actions.tap then run(actions.tap) end
    end, {type = 'oneshot', timeout = row.doubleMs})
  end

  bind(row.keys, press, options)
  -- Like Omarchy's bind_hold: observe key-up even after modifiers change
  -- or another key is released, without consuming other chords or plain keys.
  bind(row.keys, release, {release = true, transparent = true, ignore_mods = true, non_consuming = true, device = options.device})
end

return function()
  hl.bind, hl.unbind, hl.define_submap = bind, unbind, submap
  local config = dofile(dir .. 'bindings.lua')
  hl.config({input = {kb_options = 'lv5:caps_switch', kb_file = config.layout and dir .. config.layout or ''}})
  for _, keys in ipairs(config.remove) do unbind(keys) end
  -- XKB still sets Mod3 for the chord. Consume the layer key itself so an
  -- IME never treats ISO_Level5_Shift as a request to commit its preedit.
  bind('ISO_Level5_Shift', hl.dsp.no_op(), {ignore_mods = true})
  for _, row in ipairs(config.rows) do
    if row.original then
      -- A single shortcut can run several actions in order (e.g. Alt+Tab).
      for _, entry in ipairs(assert(defaults[row.original], 'Missing system shortcut: ' .. row.original)) do
        bind(row.keys, entry.action, entry.options)
      end
    else
      bind_action(row)
    end
  end
  -- Only a real compositor load can acknowledge a generation, not the menu scanner.
  if type(hl.dsp.exec_cmd) ~= 'function' then return end
  local file = assert(io.open(dir .. 'defaults.tmp', 'w'))
  file:write(config.revision, '\n')
  for keys, group in pairs(defaults) do
    file:write(keys, '\t', group[1].label:gsub('%c', ' '), '\n')
  end
  assert(file:close())
  assert(os.rename(dir .. 'defaults.tmp', dir .. 'defaults'))
end
