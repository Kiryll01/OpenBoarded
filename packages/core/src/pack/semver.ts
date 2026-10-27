/**
 * Small semver helper for pack `engine` ranges.
 * Supports: `1.2.3`, `^1.2.3`, `>=1.2.3 <2.0.0` (space-separated comparators).
 */

export interface Version {
  major: number
  minor: number
  patch: number
}

export function parseVersion(raw: string): Version {
  const m = raw.trim().match(/^(\d+)\.(\d+)\.(\d+)$/)
  if (!m) throw new Error(`Invalid version "${raw}"`)
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) }
}

export function compareVersion(a: Version, b: Version): number {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  return a.patch - b.patch
}

export function satisfies(version: string, range: string): boolean {
  const v = parseVersion(version)
  const parts = range.trim().split(/\s+/)
  if (parts.length === 1 && parts[0]!.startsWith('^')) {
    return satisfiesCaret(v, parseVersion(parts[0]!.slice(1)))
  }
  if (parts.length === 1 && /^\d+\.\d+\.\d+$/.test(parts[0]!)) {
    return compareVersion(v, parseVersion(parts[0]!)) === 0
  }
  for (const part of parts) {
    if (part.startsWith('>=')) {
      if (compareVersion(v, parseVersion(part.slice(2))) < 0) return false
    } else if (part.startsWith('<=')) {
      if (compareVersion(v, parseVersion(part.slice(2))) > 0) return false
    } else if (part.startsWith('>')) {
      if (compareVersion(v, parseVersion(part.slice(1))) <= 0) return false
    } else if (part.startsWith('<')) {
      if (compareVersion(v, parseVersion(part.slice(1))) >= 0) return false
    } else if (part.startsWith('=')) {
      if (compareVersion(v, parseVersion(part.slice(1))) !== 0) return false
    } else {
      throw new Error(`Unsupported range comparator in "${range}"`)
    }
  }
  return true
}

function satisfiesCaret(v: Version, base: Version): boolean {
  if (compareVersion(v, base) < 0) return false
  if (base.major > 0) return v.major === base.major
  if (base.minor > 0) return v.major === 0 && v.minor === base.minor
  return v.major === 0 && v.minor === 0 && v.patch === base.patch
}
