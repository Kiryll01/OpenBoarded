/**
 * Effect compiler — converts card YAML effect/bad_stuff fields to primitive ASTs.
 *
 * Domain-specific notation like `{ type: lose_levels, n: 1 }` becomes a tree
 * of EffectNodes using registered primitives (`gain`, `move`, `max_by`, …).
 * The compiled tree is stored on the entity template at load time and evaluated
 * at runtime by the `apply` primitive.
 */

import { parseEffect, yamlToEffect } from '../parser/index.js'
import type { EffectNode } from '../types/concepts.js'

export const COMPILED_EFFECT_KEY = '_compiled_effect'
export const COMPILED_BAD_STUFF_KEY = '_compiled_bad_stuff'
export const COMPILED_ON_PLAY_KEY = '_compiled_on_play'

/**
 * Compile a card effect YAML value to a primitive AST.
 *
 * Accepts:
 *   - string  — parsed directly by parseEffect (function-call or YAML syntax)
 *   - array   — compiled as a sequence of effects
 *   - object with `type` key — domain-specific notation compiled to primitives
 *   - other YAML object — delegated to yamlToEffect (bind/if/condition structures)
 *   - null/undefined — empty sequence
 */
export function compileCardEffect(yaml: unknown): EffectNode {
  if (yaml === null || yaml === undefined) {
    return { kind: 'sequence', steps: [] }
  }
  if (typeof yaml === 'string') {
    return parseEffect(yaml)
  }
  if (Array.isArray(yaml)) {
    // A list of plain effects reads like a flow `do:` list: a `bind` with no
    // `then` scopes over the steps after it. (Lists holding domain notation
    // are compiled item by item.)
    if (!yaml.some(isDomainEffect)) return yamlToEffect(yaml)
    const steps = yaml.map((item) => compileCardEffect(item))
    return steps.length === 1 ? steps[0]! : { kind: 'sequence', steps }
  }
  if (typeof yaml === 'object') {
    const o = yaml as Record<string, unknown>
    if (typeof o['type'] === 'string') {
      return compileDomainEffect(o)
    }
    return yamlToEffect(yaml)
  }
  return { kind: 'literal', value: false }
}

function isDomainEffect(item: unknown): boolean {
  return (
    typeof item === 'object' &&
    item !== null &&
    !Array.isArray(item) &&
    typeof (item as Record<string, unknown>)['type'] === 'string'
  )
}

// ---------------------------------------------------------------------------
// Domain effect → primitive AST
// ---------------------------------------------------------------------------

function compileDomainEffect(o: Record<string, unknown>): EffectNode {
  const type = o['type'] as string
  switch (type) {
    case 'lose_levels': {
      const n = typeof o['n'] === 'number' ? o['n'] : 1
      // gain(target, level, -n) where `target` is bound by the caller
      return callNode('gain', [ident('target'), lit('level'), lit(-n)])
    }

    case 'death': {
      // Death: a two-step sequence — drain levels to 1 then a marker
      return {
        kind: 'sequence',
        steps: [
          callNode('gain', [ident('target'), lit('level'), lit(-9)]),
          lit('death'),
        ],
      }
    }

    case 'lose_item': {
      // bind item = max_by(hand, item => getStat(item, value)); move(item, discard)
      return {
        kind: 'bind',
        name: 'item',
        value: callNode('max_by', [
          ident('hand'),
          {
            kind: 'lambda',
            params: ['item'],
            body: callNode('getStat', [ident('item'), lit('value')]),
          },
        ]),
        then: callNode('move', [ident('item'), lit('discard')]),
      }
    }

    case 'discard_cards': {
      const n = typeof o['n'] === 'number' ? o['n'] : 1
      return lit(`discard_cards:${n}`)
    }

    case 'lose_race':
      return lit('lose_race')

    case 'lose_class':
      return lit('lose_class')

    case 'lose_slot': {
      const slot = typeof o['slot'] === 'string' ? o['slot'] : 'unknown'
      return lit(`lose_slot:${slot}`)
    }

    case 'lose_equipped':
      return lit('lose_equipped')

    default:
      return lit(`effect:${type}`)
  }
}

// ---------------------------------------------------------------------------
// Tiny AST helpers
// ---------------------------------------------------------------------------

function ident(name: string): EffectNode {
  return { kind: 'ident', path: [name] }
}

function lit(value: string | number | boolean): EffectNode {
  return { kind: 'literal', value }
}

function callNode(name: string, positional: EffectNode[]): EffectNode {
  return { kind: 'call', name, args: {}, positional }
}
