/**
 * Node-only: file access backed by node:fs and node:path (BOO-336).
 *
 * Importing this module installs `nodeFiles` as the loader's default file
 * access, which is what the Node entry (`@boardsmith/core`) always did.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { installFileAccess, type FileAccess } from '../files.js'

export const nodeFiles: FileAccess = {
  resolve: (dir, relative) => path.resolve(dir, relative),
  dirname: (file) => path.dirname(file),
  readText: (file) => readFileSync(file, 'utf8'),
}

installFileAccess(nodeFiles)
