/**
 * Parse the optional top-level `bot:` section of game.yaml (D20):
 *
 *   bot:
 *     view:
 *       fields: { my_gold: "getStat(current_player, gold)" }
 *       reveal_hidden: false
 *
 * Per-action hints (`bot: { weight }`) live on the action itself, see
 * `flow/parse.ts`.
 */

import { checkEffect } from '../checker/index.js'
import { ParseError } from '../parser/error.js'
import { parseEffect, yamlToEffect } from '../parser/index.js'
import type { PackFunctionScope } from '../primitives/pack-scope.js'
import type { BotInfo } from '../types/concepts.js'
import type { LoadDiagnostic } from '../types/diagnostics.js'

export function parseBotSection(
  doc: Record<string, unknown>,
  file: string,
  diagnostics: LoadDiagnostic[],
  packFunctions?: PackFunctionScope,
): BotInfo | undefined {
  const raw = doc['bot']
  if (raw === undefined || raw === null) return undefined
  const at = `${file}:bot`
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    diagnostics.push({ severity: 'error', file, message: 'bot must be a mapping' })
    return undefined
  }
  const view = (raw as Record<string, unknown>)['view']
  if (view === undefined || view === null) return undefined
  if (typeof view !== 'object' || Array.isArray(view)) {
    diagnostics.push({ severity: 'error', file, message: 'bot.view must be a mapping' })
    return undefined
  }
  const v = view as Record<string, unknown>

  const info: BotInfo = { fields: {}, revealHidden: v['reveal_hidden'] === true }
  const fields = v['fields']
  if (fields !== undefined && fields !== null) {
    if (typeof fields !== 'object' || Array.isArray(fields)) {
      diagnostics.push({ severity: 'error', file, message: 'bot.view.fields must be a mapping' })
    } else {
      for (const [name, src] of Object.entries(fields as Record<string, unknown>)) {
        try {
          const node = typeof src === 'string' ? parseEffect(src) : yamlToEffect(src)
          for (const d of checkEffect(node, { file: `${at}.view.fields.${name}`, packFunctions })) {
            diagnostics.push({
              ...d,
              severity: 'warning',
              message: `${at}.view.fields.${name}: ${d.message}`,
            })
          }
          info.fields[name] = node
        } catch (err) {
          diagnostics.push({
            severity: 'error',
            file,
            ...(err instanceof ParseError ? { line: err.line, col: err.col } : {}),
            message: `${at}.view.fields.${name}: ${err instanceof Error ? err.message : String(err)}`,
          })
        }
      }
    }
  }
  return info
}
