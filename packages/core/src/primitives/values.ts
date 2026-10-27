import type { EffectNode, Entity, Lambda } from '../types/concepts.js'
import type { PrimitiveContext } from './registry.js'

export function asEntityId(value: unknown): string {
  if (typeof value === 'string') return value
  if (isEntity(value)) return value.id
  throw new Error(`Expected entity, got ${describe(value)}`)
}

export function asEntity(value: unknown): Entity {
  if (isEntity(value)) return value
  throw new Error(`Expected entity object, got ${describe(value)}`)
}

export function isEntity(value: unknown): value is Entity {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof (value as { id: unknown }).id === 'string' &&
    'type' in value
  )
}

export function asNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value !== '' && Number.isFinite(Number(value))) {
    return Number(value)
  }
  throw new Error(`Expected number, got ${describe(value)}`)
}

export function asString(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (isEntity(value)) return value.id
  throw new Error(`Expected string, got ${describe(value)}`)
}

export function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  throw new Error(`Expected list, got ${describe(value)}`)
}

export function labelOf(value: unknown): string {
  if (isEntity(value)) {
    const name = value.props['name']
    if (typeof name === 'string' && name.length > 0) return name
    return value.id
  }
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return describe(value)
}

export function valueOf(item: unknown): unknown {
  if (isEntity(item)) return item.id
  return item
}

export function isTruthy(value: unknown): boolean {
  if (value === false || value === 0 || value === '' || value === null || value === undefined) {
    return false
  }
  return true
}

/** Apply a predicate / map expression to one collection item (`it`, or lambda params). */
export function evalOverItem(
  ctx: PrimitiveContext,
  expr: EffectNode,
  item: unknown,
): unknown {
  if (expr.kind === 'lambda') {
    return ctx.eval(expr.body, bindingsForLambda(expr, item))
  }
  return ctx.eval(expr, { it: item })
}

function bindingsForLambda(lambda: Lambda, item: unknown): Record<string, unknown> {
  const bindings: Record<string, unknown> = { it: item }
  const name = lambda.params[0]
  if (name) bindings[name] = item
  return bindings
}

function describe(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'list'
  return typeof value
}
