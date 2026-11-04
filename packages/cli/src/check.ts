#!/usr/bin/env npx tsx
/**
 * Validate a game pack and report diagnostics.
 *
 *   npm run check -- ../boardsmith-packs/games/tic-tac-toe
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { isLoadError, loadGameYaml, loadPack, PackError } from '@boardsmith/core'
import type { LoadDiagnostic } from '@boardsmith/core'

function packDirFromArgs(): string {
  const args = process.argv.slice(2)
  for (const a of args) {
    if (!a.startsWith('--')) return path.resolve(a)
  }
  const here = path.dirname(fileURLToPath(import.meta.url))
  const fallback = path.resolve(here, '../../../../boardsmith-packs/games/tic-tac-toe')
  if (existsSync(fallback)) return fallback
  console.error('Usage: openboarded check <pack-directory>')
  process.exit(1)
}

function formatDiagnostic(d: LoadDiagnostic): string {
  const level = d.severity === 'error' ? 'ERROR' : 'WARN '
  const loc =
    d.line != null
      ? `${d.file}:${d.line}${d.col != null ? `:${d.col}` : ''}`
      : d.file
  const hint = d.suggestion ? `\n        hint: ${d.suggestion}` : ''
  return `  ${level}  ${loc}\n        ${d.message}${hint}`
}

async function main(): Promise<void> {
  const packDir = packDirFromArgs()

  let gameDir = packDir
  try {
    const pack = loadPack(packDir)
    const entryFile = pack.manifest.entry ?? 'game.yaml'
    gameDir = path.dirname(path.join(packDir, entryFile))
    console.log(`Checking pack: ${pack.manifest.name} (${pack.manifest.id}@${pack.manifest.version})`)
  } catch (err) {
    if (err instanceof PackError) {
      console.error(`pack.yaml error: ${err.message}`)
      process.exitCode = 1
      return
    }
    throw err
  }

  let errors: LoadDiagnostic[] = []
  let warnings: LoadDiagnostic[] = []
  try {
    const result = await loadGameYaml(gameDir)
    warnings = result.warnings
  } catch (err) {
    if (isLoadError(err)) {
      errors = err.errors
    } else {
      console.error(err instanceof Error ? err.message : String(err))
      process.exitCode = 1
      return
    }
  }

  for (const d of [...errors, ...warnings]) {
    console.log(formatDiagnostic(d))
  }

  if (errors.length > 0) {
    console.log()
    console.log(`Found ${errors.length} error(s), ${warnings.length} warning(s).`)
    process.exitCode = 1
  } else if (warnings.length > 0) {
    console.log()
    console.log(`OK — ${warnings.length} warning(s).`)
  } else {
    console.log('  OK — no issues found.')
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
