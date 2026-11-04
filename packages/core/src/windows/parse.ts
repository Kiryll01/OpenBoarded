/**
 * Parse the `windows:` section of game.yaml into `Window` definitions.
 *
 *   windows:
 *     interference:
 *       open_to: all_players        # current_player | all_players | opponents | <expression>
 *       closes_when: all_pass       # all_pass | one_pass | { after_n: 2 }
 *       allows: [one_shot, curse]
 */

import { parseExpression } from '../parser/index.js'
import type { Window, WindowAudience, WindowClose } from '../types/concepts.js'
import type { LoadDiagnostic } from '../types/diagnostics.js'

export function parseWindowsSection(
  raw: unknown,
  file: string,
  diagnostics: LoadDiagnostic[],
): Window[] {
  if (raw === undefined || raw === null) return []
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: 'windows must be a mapping' })
    return []
  }
  const out: Window[] = []
  for (const [id, body] of Object.entries(raw as Record<string, unknown>)) {
    const at = `${file}:windows.${id}`
    const o = body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {}
    out.push({
      id,
      openTo: parseAudience(o['open_to'] ?? o['openTo'], at, diagnostics),
      closesWhen: parseClose(o['closes_when'] ?? o['closesWhen'], at, diagnostics),
      allows: Array.isArray(o['allows']) ? o['allows'].map(String) : [],
    })
  }
  return out
}

function parseAudience(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
): WindowAudience {
  if (raw === undefined || raw === null) return 'all_players'
  if (raw === 'current_player' || raw === 'all_players' || raw === 'opponents') return raw
  if (typeof raw === 'string') {
    try {
      return parseExpression(raw.trim())
    } catch {
      diagnostics.push({
        severity: 'warning',
        file: at.split(':')[0] ?? at,
        message: `${at}.open_to: unparseable audience "${raw}"; using all_players`,
      })
    }
  }
  return 'all_players'
}

function parseClose(
  raw: unknown,
  at: string,
  diagnostics: LoadDiagnostic[],
): WindowClose {
  if (raw === undefined || raw === null) return 'all_pass'
  if (raw === 'all_pass' || raw === 'one_pass') return raw
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>
    const n = o['after_n'] ?? (o['type'] === 'after_n' ? o['n'] : undefined)
    if (typeof n === 'number' && Number.isFinite(n) && n >= 0) {
      return { type: 'after_n', n: Math.floor(n) }
    }
  }
  diagnostics.push({
    severity: 'warning',
    file: at.split(':')[0] ?? at,
    message: `${at}.closes_when: unsupported rule ${JSON.stringify(raw)}; using all_pass`,
  })
  return 'all_pass'
}
