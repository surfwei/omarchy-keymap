import { hyprland, runCommand, shellJoin } from './commands.js'
import { policy } from './policy.js'
import { t, isEnglish, modeLabel } from './i18n.js'
import { pretty } from './keymap.js'
import { fieldsFor, setValue, argumentsOf, validation, labelOf, addExtra, removeExtra } from './params/index.js'

/** @param {string} id DOM id. */
const el = id => document.getElementById(id)
/** @param {string} text Label. @param {Function} handler Click handler. */
function button(text, handler) {
  /** Non-submitting control even inside the parameter form. */
  const control = document.createElement('button')
  control.type = 'button'
  control.textContent = text
  control.onclick = handler
  return control
}
/** Normalize old script spellings without changing preview arguments. @param {string} value Query or route. */
const normalize = value => value.toLowerCase().trim().replace(/[\s-]+/g, ' ')
/** Filter keys stay identical in both languages, including the server's categories. */
const categoriesEn = {
  全部操作: 'All actions', 我的收藏: 'Favorites', 内部命令: 'Internal commands', 自定义: 'Custom',
  桌面外观: 'Desktop & appearance', 应用与启动: 'Apps & launchers', 文件与网络: 'Files & network',
  硬件设备: 'Hardware', 影音与输入: 'Media & input', 电源管理: 'Power',
  开发与助手: 'Development & agents', 软件维护: 'Software maintenance', 更新与备份: 'Updates & backups',
  系统与安全: 'System & security', 系统设置: 'System settings', 诊断与状态: 'Diagnostics & status', 其他: 'Other'
}
/** @param {string} key Stable category key. */
const categoryLabel = key => t(key, categoriesEn[key] ?? key)
/** Prefer a short, descriptive catalog summary to ambiguous verbs such as "set".
 * @param {object} item CLI metadata. */
function englishTitle(item) {
  if (item.summary && item.summary.length <= 64) return item.summary.replace(/\.$/, '')
  /** Include the group to distinguish similar commands in the keyboard view. */
  const title = item.route.replace(/^omarchy /, '').replaceAll('-', ' ') || item.name
  return title[0].toUpperCase() + title.slice(1)
}
/** @param {object} saved Only unedited default labels have a translated counterpart. */
const savedLabel = saved => t(saved.label, saved.labelEn ?? saved.label)
/** @param {object} item Search result or preset. */
const rowLabel = item => item.saved ? savedLabel(item.saved) : t(item.zh, item.en)
/** @param {object} item Keep literal CLI routes and user commands intact. */
const rowPath = item => item.saved?.command || (item.source === 'hypr' ? t(item.summary, item.group) : item.route)
/** @param {object} field Choice declaration. @param {string} value Original CLI spelling. */
function choiceLabel(field, value) {
  if (!value) return field.required ? t('请选择', 'Select an option') : t('默认', 'Default')
  return field.choiceLabels && Object.hasOwn(field.choiceLabels, value) ? t(...field.choiceLabels[value]) : value
}
/** @param {boolean} remove Whether this is an extra argument. */
const argumentButton = remove => remove ? t('移除参数', 'Remove argument') : t('添加参数', 'Add argument')
/** Translate only known catalog error prefixes, leaving paths and host stderr untouched.
 * @param {string} message Error returned by the local catalog endpoint. */
function catalogError(message) {
  if (!isEnglish()) return message
  return message
    .replace(/^LOCAL · 无法执行 omarchy，请检查链接和执行权限：/, 'LOCAL · Cannot run omarchy. Check the link and execute permissions: ')
    .replace(/^(LOCAL · omarchy commands (?:--all )?--json) 退出码 (\S+?)：/, '$1 exited with $2: ')
    .replace(/^LOCAL · omarchy 命令目录不是有效的 JSON：/, 'LOCAL · Invalid JSON in the omarchy catalog: ')
    .replace(/^LOCAL · Omarchy 命令目录格式无效：需要 \{ ok: true, commands: \[…\] \}$/, 'LOCAL · Expected { ok: true, commands: […] }')
    .replace(/^LOCAL · Omarchy 命令目录格式无效：/, 'LOCAL · Invalid Omarchy catalog format: ')
    .replace(/^LOCAL · Omarchy 命令目录没有可显示的命令$/, 'LOCAL · No commands to display in the Omarchy catalog')
}
/** One row per operation, even when several aliases match. @param {object} item Source metadata. */
function indexItem(item) {
  /** Search routes and translated names before descriptions. */
  const names = [item.zh, item.route, item.route.replace(/^omarchy /, ''), item.en, ...item.aliases].map(normalize)
  /** Index both languages once, independent of the language currently displayed. */
  const details = [item.summary !== item.en && item.summary, item.summaryEn, item.category, categoriesEn[item.category], item.group, item.groupLabel]
  return { ...item, names, haystack: names.join(' ') + ' ' + normalize(details.filter(Boolean).join(' ')) }
}
/** @param {object[]} items Filtered by category. @param {string} input Search. */
function search(items, input) {
  /** Normalized search string. */
  const q = normalize(input)
  if (!q) return items
  /** Terms can occur in any order. */
  const terms = q.split(' ')
  /** Canonical and exact alias hits precede substring hits. */
  const buckets = [[], [], []]
  for (const item of items) {
    if (!terms.every(t => item.haystack.includes(t))) continue
    /** First matching canonical spelling, then alias. */
    const match = item.names.indexOf(q)
    buckets[match < 0 ? 2 : match < 4 ? 0 : 1].push(item)
  }
  return buckets.flat()
}
/** Native dispatchers are separate from the CLI's hyprland group. */
const dispatchers = hyprland.map(op => indexItem({
  source: 'hypr', route: op.command, command: op.command, zh: op.zh, en: op.en, summary: op.en,
  aliases: [], group: op.category, category: 'Hyprland', examples: []
}))
/** Fixed Shell IPC actions. Audio source switching changes players, not tracks. */
const playback = [
  ['previous', '上一首', 'Previous track', '切到上一首歌曲。', '切歌'],
  ['playPause', '播放 / 暂停', 'Play / Pause', '按一次暂停，再按一次继续播放。', '播放暂停'],
  ['next', '下一首', 'Next track', '切到下一首歌曲。', '切歌'],
  ['pause', '仅暂停', 'Pause only', '暂停播放，重复按不会继续播放。', '暂停播放'],
  ['play', '播放', 'Play', '开始或继续播放。', '恢复播放']
].map(([method, zh, en, summary, alias]) => {
  /** The full invocation distinguishes these presets when reopening a binding. */
  const command = `omarchy shell media ${method}`
  return indexItem({
    source: 'media', route: command, command, zh, en, summary, summaryEn: '',
    aliases: ['音乐', '媒体', 'music', alias], group: 'media', category: '影音与输入', examples: []
  })
})
/** Custom commands are not executed while editing. */
const custom = indexItem({
  source: 'custom', route: 'custom', zh: '自定义命令', en: 'Custom command',
  summary: '仅填写你信任的命令。请勿输入密码或令牌。',
  summaryEn: 'Only enter commands you trust. Never enter passwords or tokens.',
  aliases: [], group: '', category: '自定义', examples: []
})
/** @param {object} item Command record. @param {string[]} args Literal CLI arguments. */
function plan(item, args) {
  /** Custom snippets are not generally classifiable. Flag obvious destructive commands, not an assurance of safety. */
  if (item.source === 'custom') {
    /** Original one-line shell input. */
    const command = el('shell').value.trim()
    /** Known privileged or disruptive words require explicit confirmation. */
    const confirm = /\b(?:sudo|doas|shutdown|reboot|poweroff|halt|logout|hibernate|suspend|reset|wipefs|mkfs|rm|remove|uninstall|reinstall|chmod|chown|restore)\b/i.test(command)
    return { command, mode: el('runMode').value, confirm }
  }
  if (item.source === 'hypr' || item.source === 'media') return { command: item.command, mode: 'direct', confirm: false }
  return { command: shellJoin([...item.invocation.split(' '), ...args]), ...policy(item, args) }
}

/** @param {(action:object)=>void} use Pass a detached, completed binding to the keyboard. */
export function createLibrary(use) {
  /** Session presets; removing one never edits a shortcut. */
  const favorites = []
  /** @type {object[]} CLI records for the current catalog. */
  let commands = []
  /** @type {object[]} CLI commands plus dispatchers. */
  let all = []
  /** Active category. */
  let category = '全部操作'
  /** @type {object[]} Results backing every loaded page, in display order. */
  let matches = []
  /** Show removal feedback until the next search or filter change. */
  let removed = false
  /** @type {() => string} Localized feedback for the current draft. */
  let notice
  /** An explicit edit takes precedence even when it matches the default text. */
  let defaultName = true
  /** @type {object} Current catalog item. */
  let current
  /** @type {object} Active argument model. */
  let spec
  /** @type {object} Preview snapshot, only emitted after form validation. */
  let prepared
  /** @type {AbortController} Cancel stale requests on mode changes. */
  let loading
  /** @type {string} Prevent repeated catalog reads. */
  let loaded = ''
  /** @type {{mode:string, count:number} | {error:string} | undefined} Last catalog response. */
  let catalog
  /** Optional key-first assignment, retained while changing the catalog filter. */
  let targetKey = ''
  /** @type {Map<object,HTMLInputElement|HTMLSelectElement>} Field models to native inputs. */
  const controls = new Map()

  /** Update navigation without reconstructing the picker or changing the target. */
  function showTarget() {
    /** Format the original trigger in the current language. */
    const key = targetKey && pretty(targetKey)
    el('backToKey').textContent = key ? t(`返回 ${key}`, `Back to ${key}`) : t('返回键盘', 'Back to Keymap')
    el('use').textContent = targetKey ? t(`绑定到 ${key}`, `Bind to ${key}`) : t('选择键位', 'Choose a key')
  }
  /** Render pending, failed or successful metadata requests without initiating one. */
  function showSource() {
    el('loadError').hidden = !catalog || !('error' in catalog)
    if (!catalog) {
      el('source').textContent = t('正在读取命令目录…', 'Loading command catalog…')
    } else if ('error' in catalog) {
      el('source').textContent = t('Omarchy 目录不可用', 'Omarchy catalog unavailable')
      el('loadError').textContent = t(`无法读取目录：${catalog.error}。可重新进入操作库重试。`,
        `Could not load the catalog. Reopen the Action library to try again. Details: ${catalogError(catalog.error)}`)
    } else {
      /** The demo version is fixed by the bundled snapshot. */
      const source = catalog.mode === 'DEMO' ? t('离线 4.6.1-1', 'Offline 4.6.1-1') : t('本机目录', 'Local catalog')
      el('source').textContent = t(`${source} · ${catalog.count} 条公开命令 · ${dispatchers.length} 项 Hyprland 操作`,
        `${source} · ${catalog.count} public command${catalog.count === 1 ? '' : 's'} · ${dispatchers.length} Hyprland actions`)
    }
  }
  /** @param {() => string} [message] Resolve feedback again after switching languages. */
  function showNotice(message) {
    notice = message
    el('notice').textContent = message?.() ?? ''
  }
  /** Display metadata only. Never touch command input, selected mode or expanded examples. */
  function showDetails() {
    /** CLI breadcrumbs keep the canonical group separate from its translation. */
    const categoryName = categoryLabel(current.category)
    el('kind').textContent = current.hidden ? t('内部命令 · 仅查看', 'Internal command · Read only')
      : current.source === 'cli' ? `Omarchy / ${categoryName} / ${t(current.groupLabel, current.group)}` : categoryName
    el('opTitle').textContent = t(current.zh, current.en)
    /** Avoid repeating short English summaries already used as the title. */
    const description = current.summaryEn ?? (current.source === 'hypr' ? current.group
      : current.summary.replace(/\.$/, '') === current.en ? '' : current.summary)
    el('description').textContent = t(current.summary, description)
    el('description').hidden = !el('description').textContent
    if (defaultName) el('presetName').value = rowLabel(current)
  }
  /** @param {object} item CLI, dispatcher or preset. */
  function choose(item) {
    current = item
    el('empty').hidden = !!item
    el('content').hidden = !item
    el('detail').scrollTop = 0
    showNotice()
    if (!item) return
    /** Exact source record and optional preset copy. */
    const { saved } = item
    /** The bare custom action has its own form. */
    const isCustom = item.source === 'custom'
    defaultName = !saved || saved.labelEn != null
    if (!defaultName) el('presetName').value = saved.label
    showDetails()
    el('examples').hidden = !item.examples.length
    el('examples').open = false
    el('fullPreview').open = false
    el('sample').textContent = item.examples.join('\n')
    el('customFields').hidden = !isCustom
    el('shell').disabled = !isCustom
    el('shell').required = isCustom
    el('shell').value = isCustom ? saved?.command || '' : ''
    el('runMode').value = saved?.mode || 'direct'
    el('saveArea').hidden = !!item.hidden
    el('forget').hidden = !favorites.includes(item)
    spec = item.source === 'cli' && !item.hidden ? fieldsFor(item) : { fields: [] }
    if (saved) {
      for (const [i, entry] of saved.values.entries()) {
        // Another machine may have a different CLI argument layout. Preserve the exact reviewed command.
        if ((entry.extra && !addExtra(spec, spec.fields[entry.repeatIndex])) || !spec.fields[i]) {
          return choose({ ...custom, saved: { ...saved, values: [] } })
        }
        setValue(spec, spec.fields[i], entry.value)
      }
    }
    drawFields()
  }
  /** Render one action's controls without replacing the keyboard or search field. */
  function drawFields() {
    controls.clear()
    el('params').replaceChildren()
    for (const [index, field] of spec.fields.entries()) {
      /** Container preserves label association even for branch-specific controls. */
      const box = document.createElement('div')
      /** Native field. */
      const input = document.createElement(field.kind === 'choice' ? 'select' : 'input')
      input.id = `param-${index}`
      /** Display the declaration as text, never HTML. */
      const label = document.createElement('label')
      label.htmlFor = input.id
      label.textContent = labelOf(field)
      if (field.kind === 'choice') {
        input.add(new Option(choiceLabel(field, ''), ''))
        for (const value of field.choices) input.add(new Option(choiceLabel(field, value), value))
        input.value = field.value
      } else if (field.kind === 'switch') {
        input.type = 'checkbox'
        input.checked = !!field.value
      } else {
        input.value = field.value
        input.className = 'w-full'
        if (field.integer) input.inputMode = 'numeric'
      }
      controls.set(field, input)
      /** Retain text focus; structural choices replace their dynamic descendants. */
      input.addEventListener(field.kind === 'text' ? 'input' : 'change', () => {
        setValue(spec, field, field.kind === 'switch' ? (input.checked ? field.flag : '') : input.value)
        if (field.branches) {
          drawFields()
          controls.get(field)?.focus({ preventScroll: true })
        } else preview()
      })
      if (field.kind === 'switch') {
        label.className = 'flex items-center gap-2'
        label.prepend(input)
        box.append(label)
      } else box.append(label, input)
      if (field.extra || field.repeat) {
        /** Add and remove only arguments in this repeat group. */
        const edit = button(argumentButton(field.extra), () => {
          if (field.extra) removeExtra(spec, field)
          else addExtra(spec, field)
          drawFields()
        })
        edit.className = 'link'
        edit.toggleAttribute('data-remove', !!field.extra)
        box.append(edit)
      }
      el('params').append(box)
    }
    if (spec.allowExtra && !spec.fields.some(f => f.repeat && !f.extra)) {
      /** Commands with undeclared arguments can still accept literal tokens. */
      const add = button(argumentButton(false), () => { addExtra(spec); drawFields() })
      add.className = 'link justify-self-start'
      el('params').append(add)
    }
    preview()
  }
  /** Re-evaluate dependent labels and validity without replacing any native controls. */
  function validateFields() {
    for (const [field, input] of controls) {
      /** Hidden branch values never enter argv or validation. */
      const inactive = field.active?.() === false
      input.closest('div').hidden = inactive
      input.disabled = inactive
      input.required = !!(field.required || field.requireWhen?.())
      input.setCustomValidity(validation(field, spec.fields) || '')
      input.labels[0].lastChild.textContent = labelOf(field)
    }
    /** The custom command is also a single-line field with localized validation. */
    const shell = el('shell')
    shell.setCustomValidity(shell.required && !shell.value.trim() ? t('请先填写有效命令。', 'Enter a valid command first.') : '')
  }
  /** Translate only the status of the current preview, not its literal command. */
  function showGuard() {
    if (current.hidden) {
      el('guard').textContent = t('内部命令只能查阅，不可绑定或收藏。', 'Internal commands are read-only. You can’t bind or favorite them.')
    } else if (!prepared) {
      el('preview').textContent = current.source === 'custom' && !el('shell').value.trim()
        ? t('等待输入命令', 'Waiting for a command') : t('请移除控制字符', 'Remove control characters')
      el('guard').textContent = ''
    } else {
      el('guard').textContent = prepared.confirm
        ? t('高风险操作 · 每次触发需在终端输入 y 确认，不允许静默执行。', 'High risk · Type y in the terminal to confirm each time. Silent execution is disabled.')
        : `${modeLabel(prepared.mode, false)} · ${t('预览时不会执行', 'Preview does not execute commands')}`
    }
  }
  /** Synchronize validation, preview and terminal guards on each input. */
  function preview() {
    prepared = null
    showNotice()
    validateFields()
    if (current.hidden) {
      el('preview').textContent = [current.invocation, current.args].filter(Boolean).join(' ')
    } else {
      /** Argument vector, before shell quoting. */
      const args = argumentsOf(spec.fields)
      /** Reject control characters before passing any text to shellJoin or runCommand. */
      const invalid = current.source === 'custom' ? !el('shell').value.trim() || /[\x00-\x1f\x7f]/.test(el('shell').value)
        : args.some(value => /[\x00-\x1f\x7f]/.test(value))
      if (!invalid) {
        /** Policy is recomputed for every argument change, including restored favorites. */
        const { command, mode, confirm } = plan(current, args)
        /** Full wrapped command, never passed to a subprocess. */
        const launch = runCommand(command, mode, confirm)
        prepared = { command, launch, mode, confirm, source: current.source, route: current.route }
        el('preview').textContent = command
        el('wrapped').textContent = launch
      }
    }
    el('fullPreview').hidden = !prepared || prepared.launch === prepared.command
    el('guard').classList.toggle('warning', !!prepared?.confirm)
    showGuard()
  }
  /** @param {string} value New filter. */
  function filter(value) {
    category = value
    el('search').value = ''
    drawResults()
  }
  /** Rebuild category buttons only when the catalog or favorites change. */
  function drawCategories() {
    /** Stable labels, independent of selection. */
    const names = ['全部操作', '我的收藏', 'Hyprland', ...new Set(commands.filter(item => !item.hidden).map(item => item.category))]
    if (commands.some(item => item.hidden)) names.push('内部命令')
    el('categories').replaceChildren(...names.map(value => {
      /** Category navigation. */
      const control = button(categoryLabel(value), () => filter(value))
      control.dataset.category = value
      control.setAttribute('aria-pressed', value === category)
      return control
    }))
  }
  /** Render result feedback without changing the selected action. */
  function showTotal() {
    el('total').textContent = `${categoryLabel(category)} · ${matches.length}` + (removed ? t(' · 已取消收藏', ' · Removed from favorites') : '')
    el('empty').textContent = matches.length ? t('选择一项操作查看详情', 'Select an action to see its details.') : category === '我的收藏'
      ? t('还没有匹配的预设。配置操作后点击「收藏预设」。', 'No matching presets. Configure an action and add it to favorites.')
      : t('没有匹配的操作。请换个关键词或分类。', 'No matching actions. Try a different keyword or category.')
  }
  /** @param {object} [preferred] Previously bound action to inspect. @param {boolean} [forgot] Just removed a preset. */
  function drawResults(preferred, forgot = false) {
    for (const control of el('categories').children) control.setAttribute('aria-pressed', control.dataset.category === category)
    /** Filtered candidates. */
    const pool = category === '我的收藏' ? favorites : category === '全部操作' ? all : all.filter(item => item.category === category)
    matches = search(pool, el('search').value)
    removed = forgot
    showTotal()
    el('items').replaceChildren()
    /** Highlight only the selected row. */
    let active
    /** Keep the list bounded in the DOM without hiding any matches. */
    let offset = 0
    /** Incremental append also works via keyboard. */
    function append() {
      /** Render a single page at a time. */
      const end = Math.min(matches.length, offset + 50)
      for (; offset < end; offset++) {
        /** Source item or favorite. */
        const item = matches[offset]
        /** Interactive row. */
        const row = button(rowLabel(item), () => {
          active?.setAttribute('aria-pressed', 'false')
          active = row
          row.setAttribute('aria-pressed', 'true')
          choose(item)
          if (matchMedia('(max-width: 620px)').matches) el('detail').scrollIntoView({ block: 'start' })
        })
        /** Full path disambiguates duplicate labels. */
        const path = document.createElement('small')
        path.textContent = rowPath(item)
        row.append(path)
        if (item === preferred || (!preferred && !offset)) active = row
        row.setAttribute('aria-pressed', row === active)
        el('items').append(row)
      }
      if (offset < matches.length) {
        /** Pagination never changes the selected operation. */
        const more = button(t('显示更多', 'Show more'), () => { more.remove(); append(); el('items').children[end]?.focus() })
        el('items').append(more)
      }
    }
    append()
    el('items').scrollTop = 0
    choose(preferred || matches[0])
  }
  /** @param {object} [options] Optional current key, shortcut copy or custom shell request. */
  async function open(options = {}) {
    /** Source to restore after loading. */
    const { target, action } = options
    targetKey = target || ''
    el('backToKey').hidden = !target
    showTarget()
    /** The advanced catalog is fetched only on request. */
    const url = el('advanced').checked ? '/api/catalog/advanced' : '/api/catalog'
    loading?.abort()
    loading = new AbortController()
    /** Only the current navigation may populate the picker. */
    const { signal } = loading
    if (url !== loaded) {
      catalog = undefined
      loaded = ''
      showSource()
      el('empty').hidden = true
      el('total').textContent = ''
      el('content').hidden = true
      el('items').replaceChildren()
      el('categories').replaceChildren()
      el('search').disabled = el('newCommand').disabled = true
      try {
        /** Read metadata only, never user input. */
        const response = await fetch(url, { signal })
        /** Metadata from the local Bun process. */
        const data = await response.json()
        if (signal.aborted) return
        if (!response.ok) throw new Error(data.error)
        commands = data.commands.map(item => indexItem({
          ...item, source: 'cli', en: englishTitle(item), groupLabel: data.groupLabels[item.group], category: item.hidden ? '内部命令' : item.category
        }))
        catalog = { mode: data.mode, count: commands.filter(c => !c.hidden).length }
        // Presets are not additional public CLI commands.
        if (commands.some(c => c.route === 'omarchy shell' && !c.hidden)) commands.unshift(...playback)
        loaded = url
      } catch (error) {
        if (signal.aborted) return
        commands = []
        catalog = { error: error.message }
      }
      showSource()
      el('search').disabled = el('newCommand').disabled = false
      /** Start with a common, parameterized operation. */
      const screenshot = commands.find(c => c.route === 'omarchy capture screenshot')
      all = screenshot ? [screenshot, ...commands.filter(c => c !== screenshot), ...dispatchers] : [...commands, ...dispatchers]
    }
    category = '全部操作'
    el('search').value = ''
    drawCategories()
    /** Reconstruct binding fields from the independent saved values. */
    const original = action?.source === 'custom' || options.custom ? custom
      : action && (all.find(item => item.route === action.route && !item.hidden) ?? custom)
    if (original && original !== custom) el('search').value = original.route
    drawResults(original === custom ? custom : original)
    if (original && action) choose({ ...original, saved: original === custom ? { ...action, values: [] } : action })
    if (original === custom) el('shell').focus()
  }

  /** Relabel the existing pages and draft in place. Never invoke open, choose or drawFields here. */
  window.addEventListener('keymap:language', () => {
    if (!loading) return
    showTarget()
    showSource()
    if (!catalog) return
    /** Longer labels may reflow the scrollable panes, including the mobile category strip. */
    const positions = ['categories', 'items', 'detail'].map(id => {
      /** One independently scrollable pane. */
      const pane = el(id)
      return { pane, top: pane.scrollTop, left: pane.scrollLeft }
    })
    showTotal()
    /** Existing buttons retain their handlers, focus and pressed state. */
    for (const control of el('categories').children) control.textContent = categoryLabel(control.dataset.category)
    /** The only non-result is the trailing pagination button. */
    let index = 0
    /** Update even pages beyond the initially loaded fifty rows. */
    for (const row of el('items').children) {
      if (!row.hasAttribute('aria-pressed')) {
        row.textContent = t('显示更多', 'Show more')
        continue
      }
      /** A favorite may carry a user-defined label. */
      const item = matches[index++]
      row.firstChild.data = rowLabel(item)
      row.lastChild.textContent = rowPath(item)
    }
    if (current) {
      showDetails()
      /** Options have explicit values; only their visible text changes. */
      for (const [field, input] of controls) {
        if (field.kind !== 'choice') continue
        /** Native options retain their selection. */
        for (const option of input.options) option.text = choiceLabel(field, option.value)
      }
      /** Includes the standalone button for actions with no declared arguments. */
      for (const edit of el('params').querySelectorAll('button')) edit.textContent = argumentButton(edit.hasAttribute('data-remove'))
      validateFields()
      showGuard()
      if (notice) showNotice(notice)
    }
    /** Restore both axes after all text updates. */
    for (const { pane, top, left } of positions) {
      pane.scrollTop = top
      pane.scrollLeft = left
    }
  })
  /** Track explicit edits separately from localized defaults, including a temporarily empty draft. */
  el('presetName').oninput = () => { defaultName = false }
  /** Search across all categories, including script names; favorites remain an explicit filter. */
  el('search').oninput = () => {
    if (category !== '我的收藏') category = '全部操作'
    drawResults()
  }
  /** Reload only catalog metadata, preserving the target key. */
  el('advanced').onchange = () => open({ target: targetKey })
  /** Open a fresh command without hiding the catalog navigation. */
  el('newCommand').onclick = () => {
    el('items').querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false')
    choose(custom)
    el('shell').focus()
  }
  el('shell').oninput = preview
  el('runMode').onchange = preview
  /** Removing a favorite leaves all already-bound copies intact. */
  el('forget').onclick = () => {
    favorites.splice(favorites.indexOf(current), 1)
    drawResults(undefined, true)
  }
  /** Only stage validated actions; saving a favorite does not apply it. */
  el('detail').onsubmit = event => {
    event.preventDefault()
    if (!current || current.hidden) return
    if (!prepared) { showNotice(() => t('请先填写有效命令。', 'Enter a valid command first.')); return }
    /** Associate repeat groups by position, without serializing the field closures. */
    let repeatIndex = -1
    /** Preserve the user-selected branch and all its extra operands. */
    const values = spec.fields.map((field, i) => {
      if (field.repeat && !field.extra) repeatIndex = i
      return { value: field.value, extra: !!field.extra, repeatIndex }
    })
    /** Only defaults follow later language changes. A blank name uses the action's default. */
    const name = el('presetName').value.trim()
    /** Snapshot contains only plain data, never executable callbacks. */
    const saved = {
      ...prepared, values, modeLabel: modeLabel(prepared.mode, prepared.confirm),
      ...(defaultName || !name ? { label: current.zh, labelEn: current.en } : { label: name })
    }
    if (event.submitter !== el('favorite')) { use(saved); return }
    if (favorites.some(item => item.saved.label === saved.label && item.saved.launch === saved.launch)) {
      showNotice(() => t('该预设已收藏。', 'This preset is already in your favorites.'))
      return
    }
    favorites.unshift({ ...current, saved, haystack: `${current.haystack} ${normalize(saved.label)} ${normalize(saved.command)}` })
    if (category === '我的收藏') drawResults()
    showNotice(() => t(`已收藏「${saved.label}」· 共 ${favorites.length} 项，刷新后重置。`,
      `Saved “${savedLabel(saved)}” · ${favorites.length} total. Favorites reset on reload.`))
  }
  return { open }
}
