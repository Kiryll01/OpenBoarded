import { parse as parseYaml } from 'yaml'
import type { EffectNode } from '../types/concepts.js'
import { ParseError } from './error.js'
import { parseExpression } from './expression.js'

/**
 * Parse an effect from either a function-call string or a YAML snippet
 * (sequences, bind, if). Single-line function calls skip YAML entirely.
 */
export function parseEffect(source: string): EffectNode {
  const trimmed = source.trim()
  if (trimmed.length === 0) {
    throw new ParseError('empty effect', 1, 1)
  }
  if (looksLikeYaml(trimmed)) {
    try {
      return yamlToEffect(parseYaml(trimmed))
    } catch (err) {
      if (err instanceof ParseError) throw err
      const message = err instanceof Error ? err.message : String(err)
      throw new ParseError(message, 1, 1)
    }
  }
  return parseExpression(trimmed)
}

function looksLikeYaml(s: string): boolean {
  if (s.startsWith('- ') || s.startsWith('-\n') || s.startsWith('-')) {
    // A leading dash might still be a negative number in an expression;
    // YAML lists always have a newline or a space after `-`.
    if (s.startsWith('- ') || s.startsWith('-\n') || s.startsWith('---')) return true
  }
  if (s.includes('\n') && /^(bind|if|then|else|from|do|condition|effect):/m.test(s)) {
    return true
  }
  return false
}

export function yamlToEffect(doc: unknown): EffectNode {
  if (doc === null || doc === undefined) {
    return { kind: 'literal', value: false }
  }
  if (typeof doc === 'string') return parseExpression(doc)
  if (typeof doc === 'number' || typeof doc === 'boolean') {
    return { kind: 'literal', value: doc }
  }
  if (Array.isArray(doc)) {
    return { kind: 'sequence', steps: doc.map(yamlToEffect) }
  }
  if (typeof doc === 'object') {
    const o = doc as Record<string, unknown>
    if ('bind' in o) {
      return {
        kind: 'bind',
        name: String(o['bind']),
        value: yamlToEffect(o['from']),
        then: yamlToEffect(o['then'] ?? o['do']),
      }
    }
    if ('condition' in o && 'then' in o) {
      return {
        kind: 'if',
        condition: yamlToEffect(o['condition']),
        then: yamlToEffect(o['then']),
        else: 'else' in o ? yamlToEffect(o['else']) : null,
      }
    }
    if ('if' in o) {
      return yamlToEffect(o['if'])
    }
    if ('effect' in o) {
      return yamlToEffect(o['effect'])
    }
    throw new ParseError('unrecognized YAML effect mapping', 1, 1)
  }
  throw new ParseError(`unrecognized YAML effect (${typeof doc})`, 1, 1)
}
