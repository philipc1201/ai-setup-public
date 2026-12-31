const { createHash } = require('node:crypto')

const digest = value => createHash('sha256').update(value).digest('hex')
const urlId = value => value == null ? null : 'url:' + digest(value)

// Free-form browser diagnostics can embed complete URLs or split credentials.
// Preserve the failure category, engine code when available, and a fingerprint.
function diagnostic(error, label) {
  const detail = error?.message || String(error ?? '')
  // Filter before deriving any display field, including apparent engine codes.
  const line = detail.split(/[\r\n]/, 1)[0]
    .replace(/\S+/g, part => /[/?&#@\\]/.test(part) ? urlId(part) : part)
    .replace(/[\x00-\x1f\x7f]/g, ' ')
  const code = line.match(/\b(?:net::ERR_[A-Z_]+|NS_ERROR_[A-Z_]+)\b/)?.[0]
  // Keep a bounded first line for exceptions. Console text is untrusted
  // page content, so only report its category, network code and reference.
  const kind = /^(?:Timeout|Type|Syntax|Range|Reference|Abort|TargetClosed)?Error$/.test(error?.name)
    ? error.name : null
  const summary = kind && line.slice(0, 160)
  return [label, kind, summary, code, 'ref ' + digest(detail).slice(0, 12)].filter(Boolean).join(' ')
}

module.exports = { digest, urlId, diagnostic }
