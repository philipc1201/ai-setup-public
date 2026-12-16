const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const { chromium, devices } = require(path.join(os.homedir(),
  '.ai-dev-workflow/tools/playwright-check/node_modules/playwright'))

async function main(input) {
  if (!input) throw Error('Usage: node check.cjs <http(s) URL or local HTML path>')
  const url = fs.existsSync(input) ? pathToFileURL(input) : new URL(input)
  if (!['http:', 'https:', 'file:'].includes(url.protocol)) throw Error('Unsupported URL')
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'playwright-check-'))
  console.log(out)
  const browser = await chromium.launch()
  const report = {}
  try {
    for (const [name, options] of Object.entries({
      desktop: { viewport: { width: 1440, height: 900 } },
      mobile: { ...devices['Pixel 5'], deviceScaleFactor: 1 }
    })) {
      const page = await browser.newPage(options)
      const result = report[name] = { errors: [], requests: [] }
      const record = (request, reason) => {
        const { origin, pathname } = new URL(request.url())
        result.requests.push({ url: origin + pathname, reason })
      }
      page.on('requestfailed', r => record(r, r.failure()?.errorText))
      page.on('response', r => {
        if (r.status() >= 400) record(r.request(), r.status())
      })
      page.on('pageerror', e => result.errors.push(e.message))
      page.on('console', msg => {
        if (msg.type() === 'error') result.errors.push(msg.text())
      })
      try {
        const response = await page.goto(url.href, { waitUntil: 'load', timeout: 30000 })
        result.status = response?.status() ?? null
        if (result.status >= 400) process.exitCode = 1
        await page.screenshot({ path: path.join(out, name + '.png'),
          fullPage: true, animations: 'disabled', timeout: 20000 })
        Object.assign(result, await page.evaluate(() => {
          const root = document.documentElement
          return { title: document.title, width: root.clientWidth,
            overflowPx: Math.max(0, root.scrollWidth - root.clientWidth) }
        }))
      } catch (error) {
        result.failure = error.message
        process.exitCode = 1
      } finally {
        await page.close()
      }
    }
  } finally {
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
    await browser.close()
  }
}

main(process.argv[2]).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
