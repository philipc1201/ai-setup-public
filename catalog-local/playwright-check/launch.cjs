const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

// Codex's macOS sandbox blocks services browsers need, so they crash at startup and
// macOS shows a "quit unexpectedly" window. Stop before starting one.
function sandboxBlock(env = process.env, platform = process.platform) {
  return platform === 'darwin' && env.CODEX_SANDBOX === 'seatbelt'
    ? 'Browser not started: the Codex macOS sandbox crashes browsers. Rerun this same command outside the sandbox through the normal approval request.'
    : null
}

// macOS can deny Firefox access to Application Support even with -profile.
// Isolate Core Foundation paths for this child only, after resolving the browser.
module.exports = async function launchBrowser(driver, engine, timeout) {
  const blocked = sandboxBlock()
  if (blocked) throw new Error(blocked)
  if (engine !== 'firefox' || process.platform !== 'darwin')
    return driver.launch({ timeout })

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-firefox-home-'))
  function cleanup() {
    process.off('exit', cleanup)
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  }
  process.once('exit', cleanup)
  try {
    // macOS adds deny-delete ACLs if it creates these standard folders itself.
    for (const folder of ['Library/Application Support', 'Library/Caches', 'Documents', 'Downloads', 'Desktop'])
      fs.mkdirSync(path.join(home, folder), { recursive: true })
    const browser = await driver.launch({
      timeout, env: { ...process.env, CFFIXED_USER_HOME: home }
    })
    browser.once('disconnected', cleanup)
    return browser
  } catch (error) {
    cleanup()
    throw error
  }
}
module.exports.sandboxBlock = sandboxBlock
