import { createGenerator } from '@unocss/core'
import presetWind3 from '@unocss/preset-wind3'
import { loadCatalog } from './catalog/index.js'

/** Only serve the prototype, never the project directory. */
const files = ['index.html', 'style.css', 'i18n.js', 'editor.js', 'keymap.js', 'timing.js', 'backup.js', 'shortcuts.js', 'library.js', 'commands.js', 'policy.js', 'queries.js', ...new Bun.Glob('params/**/*.js').scanSync('.')]
/** Generate utility styles once, with no browser dependency or build step. */
const uno = await createGenerator({ presets: [presetWind3()] })
/** @type {string[]} */
const sources = await Promise.all(['index.html', 'editor.js', 'library.js'].map(file => Bun.file(file).text()))
/** Compiled utilities. */
const { css } = await uno.generate(sources.join('\n'))
/** @type {Record<string, Response | {GET: Function}>} */
const routes = { '/uno.css': new Response(css, { headers: { 'Content-Type': 'text/css', 'Cache-Control': 'no-cache' } }) }
for (const file of files) routes[file === 'index.html' ? '/' : `/${file}`] = new Response(Bun.file(file), {
  headers: { 'Cache-Control': 'no-cache' }
})

/** Desktop integration is opt-in. Demo and standalone previews cannot write system settings. */
const demo = Bun.argv.includes('--demo')
/** Only the live editor accepts authenticated desktop edits. */
const live = !demo && Bun.argv.includes('--live')
if (live) {
  /** Client assets remain read-only, with a separate entry point for authenticated settings. */
  const { liveRoutes } = await import('./desktop.js')
  routes['/api/keymap'] = liveRoutes()
  /** Existing desktop windows may still have an unversioned module in the HTTP cache. */
  const html = sources[0].replace('<html ', '<html data-live ')
    .replace('src="/editor.js"', `src="/editor.js?v=${Bun.hash(sources[1])}"`)
  routes['/'] = new Response(html, { headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "frame-ancestors 'none'; default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'"
  } })
}
/** @param {boolean} advanced Include internal entries for read-only browsing. */
function catalogResponse(advanced) {
  /** Cache successful reads for this session, allowing a retry after a CLI error. */
  let result
  return async () => {
    try {
      result ??= loadCatalog({ demo, advanced })
      return Response.json(await result)
    } catch (error) {
      result = null
      return Response.json({ error: error.message }, { status: 502 })
    }
  }
}
routes['/api/catalog'] = { GET: catalogResponse(false) }
routes['/api/catalog/advanced'] = { GET: catalogResponse(true) }
/** Keep the preferred port stable across launches. */
let port = 8787
/** Only the desktop menu explicitly requests a browser tab. */
const openBrowser = live && Bun.argv.includes('--open')
while (true) {
  try {
    /** Handle interrupts between requests, never halfway through a synchronous keymap update. */
    const server = Bun.serve({ hostname: '127.0.0.1', port, routes, fetch: () => new Response('Not found', { status: 404 }) })
    process.once('SIGINT', () => server.stop(true))
    console.log(`Omarchy Keymap · http://127.0.0.1:${port}/ · Ctrl+C 停止`)
    break
  } catch (error) {
    if (error.code !== 'EADDRINUSE' || port >= 8887) throw error
    if (live) {
      if (openBrowser) break
      console.error(`端口 ${port} 已占用。请先关闭正在运行的服务。`)
      process.exit(1)
    }
    port++
  }
}
if (openBrowser) Bun.spawn(['omarchy-launch-browser', `http://127.0.0.1:${port}/`], { stderr: 'inherit' })
