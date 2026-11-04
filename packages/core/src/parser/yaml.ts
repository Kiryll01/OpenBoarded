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
    return desugarBindSequence(doc.map(yamlToEffect))
  }
  if (typeof doc === 'object') {
    const o = doc as Record<string, unknown>
    if ('bind' in o) {
      const hasThen = Object.prototype.hasOwnProperty.call(o, 'then')
        || Object.prototype.hasOwnProperty.call(o, 'do')
      return {
        kind: 'bind',
        name: String(o['bind']),
        value: yamlToEffect(o['from']),
        then: hasThen
          ? yamlToEffect(o['then'] ?? o['do'])
          : { kind: 'sequence', steps: [] },
      }
    }
    if ('forEach' in o) {
      // `forEach: "tile in boardTiles()"` + `do: <effect>` loops a whole YAML
      // effect (sequence, bind, if, nested forEach) over a list.
      const head = /^\s*([A-Za-z_]\w*)\s+in\s+([\s\S]+)$/.exec(String(o['forEach']))
      if (!head) throw new ParseError('forEach must read "<name> in <list expression>"', 1, 1)
      if (!('do' in o)) throw new ParseError('forEach needs a "do" effect', 1, 1)
      return {
        kind: 'call',
        name: 'forEach',
        args: {},
        positional: [
          parseExpression(head[2]!.trim()),
          { kind: 'lambda', params: [head[1]!], body: yamlToEffect(o['do']) },
        ],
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

function desugarBindSequence(steps: EffectNode[]): EffectNode {
  if (steps.length === 0) return { kind: 'sequence', steps: [] }
  const out: EffectNode[] = []
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!
    if (step.kind === 'bind' && isOpenBind(step.then)) {
      const rest = desugarBindSequence(steps.slice(i + 1))
      out.push({
        kind: 'bind',
        name: step.name,
        value: step.value,
        then: rest,
      })
      break
    }
    out.push(step)
  }
  return out.length === 1 ? out[0]! : { kind: 'sequence', steps: out }
}

function isOpenBind(then: EffectNode): boolean {
  return then.kind === 'sequence' && then.steps.length === 0
}
