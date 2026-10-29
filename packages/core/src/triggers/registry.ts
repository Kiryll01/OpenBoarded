import type { Trigger } from '../types/concepts.js'

/**
 * Stores active triggers (game-level and manually registered).
 * Entity-type triggers are matched dynamically by the engine dispatcher.
 */
export class TriggerRegistry {
  private readonly triggers: Trigger[] = []

  add(trigger: Trigger): void {
    this.triggers.push(trigger)
  }

  addMany(triggers: Trigger[]): void {
    for (const t of triggers) this.add(t)
  }

  all(): readonly Trigger[] {
    return this.triggers
  }
}

export function isDiscardSpace(spaceId: string): boolean {
  return (
    spaceId === 'discard' ||
    spaceId.endsWith('_discard') ||
    spaceId.startsWith('discard_')
  )
}
