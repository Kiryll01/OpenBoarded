import type { GameDefinition } from './types/state.js'

/** Minimal GameDefinition used by M0 sandboxes and tests. */
export function emptyDefinition(overrides: Partial<GameDefinition> = {}): GameDefinition {
  return {
    id: overrides.id ?? 'sandbox',
    name: overrides.name ?? 'Sandbox',
    players: overrides.players ?? { min: 1, max: 6 },
    entityTypes: overrides.entityTypes ?? {},
    entityTemplates: overrides.entityTemplates ?? [],
    spaceDefinitions: overrides.spaceDefinitions ?? [],
    statDefinitions: overrides.statDefinitions ?? [],
    ruleDefinitions: overrides.ruleDefinitions ?? [],
    flow: overrides.flow ?? { phases: [] },
    subflows: overrides.subflows ?? {},
    windowDefinitions: overrides.windowDefinitions ?? [],
    dealDefinitions: overrides.dealDefinitions ?? [],
    triggers: overrides.triggers ?? [],
    setup: overrides.setup ?? { kind: 'sequence', steps: [] },
    endCondition: overrides.endCondition ?? { kind: 'literal', value: false },
    winner: overrides.winner ?? { kind: 'literal', value: false },
    constraints: overrides.constraints ?? [],
    ...(overrides.constants ? { constants: overrides.constants } : {}),
    ...(overrides.mode ? { mode: overrides.mode } : {}),
    ...(overrides.board ? { board: overrides.board } : {}),
    ...(overrides.storyteller ? { storyteller: overrides.storyteller } : {}),
    ...(overrides.botInfo ? { botInfo: overrides.botInfo } : {}),
    ...(overrides.packFunctions ? { packFunctions: overrides.packFunctions } : {}),
  }
}
