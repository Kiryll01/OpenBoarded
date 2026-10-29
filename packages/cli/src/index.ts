#!/usr/bin/env npx tsx
/**
 * openboarded CLI entry point — dispatches to sub-commands.
 *
 *   openboarded play [pack-path] [options]   (default when no subcommand)
 *   openboarded sim  <pack-path> --runs N [--seed S]
 */
const subcommand = process.argv[2]

if (subcommand === 'sim') {
  // Remove 'sim' from argv so sim.ts sees pack-path as the first positional arg
  process.argv.splice(2, 1)
  await import('./sim.js')
} else {
  await import('./play.js')
}
