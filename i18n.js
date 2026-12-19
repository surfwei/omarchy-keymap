/** @returns {boolean} The root language also controls screen reader pronunciation. */
export function isEnglish() {
  return globalThis.document?.documentElement.lang === 'en'
}

/** @param {string} zh Chinese interface text. @param {string} en English interface text. */
export function t(zh, en) { return isEnglish() ? en : zh }

/** @param {string} mode Stable launch mode. @param {boolean} confirm Requires an explicit terminal prompt. */
export function modeLabel(mode, confirm) {
  if (confirm) return t('每次触发需终端确认', 'Confirm in terminal each time')
  if (mode === 'hold') return t('执行后保留终端', 'Keep terminal open')
  if (mode === 'terminal') return t('在终端执行', 'Run in terminal')
  return t('直接执行', 'Run directly')
}

/** Keep the current tab functional when storage is blocked. @param {string} key Preference. @param {string} value Chosen setting. */
function persist(key, value) {
  try {
    if (value === 'system') localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch (error) {
    if (!['SecurityError', 'QuotaExceededError'].includes(error.name)) throw error
  }
}

/** Only annotated static labels are translated. Input values and user-defined names are never scanned. */
function initPreferences() {
  /** @type {HTMLButtonElement} */
  const language = document.getElementById('language')
  /** @type {HTMLSelectElement} */
  const theme = document.getElementById('theme')
  /** @type {HTMLMetaElement} */
  const scheme = document.querySelector('meta[name="color-scheme"]')
  /** Capture authored Chinese text before the first language change. */
  const labels = []
  /** @type {[string,string][]} Attribute to DOM property pairs. */
  const properties = [['data-en', 'textContent'], ['data-en-aria', 'ariaLabel'], ['data-en-placeholder', 'placeholder']]
  for (const [attribute, property] of properties) {
    for (const element of document.querySelectorAll(`[${attribute}]`)) {
      labels.push({ element, property, zh: element[property], en: element.getAttribute(attribute) })
    }
  }
  /** Relabel in place; option values and the hash route remain stable. */
  function translate() {
    for (const { element, property, zh, en } of labels) element[property] = t(zh, en)
    language.textContent = t('English', '中文')
    language.lang = t('en', 'zh-CN')
  }
  translate()
  /** Notify both editors after changing the root language, never reload the page. */
  language.onclick = () => {
    document.documentElement.lang = t('en', 'zh-CN')
    translate()
    persist('keymap.language', document.documentElement.lang)
    window.dispatchEvent(new Event('keymap:language'))
  }
  theme.value = scheme.content === 'light dark' ? 'system' : scheme.content
  /** Native controls and CSS colors both follow the same meta override. */
  theme.onchange = () => {
    scheme.content = theme.value === 'system' ? 'light dark' : theme.value
    persist('keymap.theme', theme.value)
  }
}

if (globalThis.document) initPreferences()
