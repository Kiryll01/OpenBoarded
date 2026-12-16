/**
 * File access for the loader, without Node (BOO-336).
 *
 * A game.yaml can name table files (`entities.<type>.source.file`). The loader
 * reads them through a `FileAccess`: the Node entry installs one backed by
 * `node:fs` (see node/files.ts), a browser host passes `memoryFiles({...})` or
 * nothing at all. This module imports nothing from Node, so the browser entry
 * can use the loader.
 */

export interface FileAccess {
  /** Resolve `relative` against directory `dir` (Node: `path.resolve`). */
  resolve(dir: string, relative: string): string
  /** Directory part of `file` (Node: `path.dirname`). */
  dirname(file: string): string
  /** Read a UTF-8 text file; throw when it does not exist. */
  readText(file: string): string
}

let installed: FileAccess | undefined

/**
 * Set the file access used when a load call passes none. The Node entry
 * (`@boardsmith/core`) installs `node:fs`; the browser entry installs nothing.
 */
export function installFileAccess(access: FileAccess | undefined): void {
  installed = access
}

/** The explicit access if given, else the installed one, else undefined. */
export function fileAccess(explicit?: FileAccess): FileAccess | undefined {
  return explicit ?? installed
}

/** Posix-style directory part; used when no file access is available. */
export function posixDirname(file: string): string {
  const normal = file.replace(/\\/g, '/')
  const i = normal.lastIndexOf('/')
  if (i < 0) return '.'
  if (i === 0) return '/'
  return normal.slice(0, i)
}

/** Join and normalize posix paths (`a/b`, `../c` → `a/c`). Absolute `relative` wins. */
export function posixResolve(dir: string, relative: string): string {
  const rel = relative.replace(/\\/g, '/')
  const joined = rel.startsWith('/') ? rel : `${dir.replace(/\\/g, '/')}/${rel}`
  const absolute = joined.startsWith('/')
  const out: string[] = []
  for (const part of joined.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop()
      else if (!absolute) out.push('..')
      continue
    }
    out.push(part)
  }
  const body = out.join('/')
  return absolute ? `/${body}` : body || '.'
}

/**
 * File access over an in-memory map of path → text, for hosts without a file
 * system (a browser). Keys are posix paths relative to the game directory
 * (`cards/doors.yaml`); pass `gameDir: '/'` or leave it out when loading.
 */
export function memoryFiles(files: Readonly<Record<string, string>>): FileAccess {
  const byPath = new Map<string, string>()
  for (const [key, text] of Object.entries(files)) byPath.set(posixResolve('/', key), text)
  return {
    resolve: (dir, relative) => posixResolve(dir === '.' ? '/' : dir, relative),
    dirname: posixDirname,
    readText(file) {
      const text = byPath.get(posixResolve('/', file))
      if (text === undefined) throw new Error(`no file "${file}" in the in-memory files`)
      return text
    },
  }
}
