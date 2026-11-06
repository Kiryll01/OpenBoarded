/**
 * Runtime state types.
 *
 * GameState is the authoritative server-side view. PlayerView is what
 * each client actually receives (hidden information removed).
 */

import type {
  Entity,
  Space,
  Rule,
  Modifier,
  Window,
  Deal,
  Trigger,
  Board,
  Storyteller,
  SubflowDefinition,
} from './concepts.js'
import type { GameEvent, DecisionLogEntry } from './events.js'
import type { DecisionRequest } from './decisions.js'
import type { Winner } from './winner.js'

export type { Winner } from './winner.js'

// ---------------------------------------------------------------------------
// Game definition — the validated, parsed description of a complete game.
// Produced by loadGameYaml() and consumed by createEngine().
// ---------------------------------------------------------------------------

export interface GameDefinition {
  id: string
  name: string
  players: { min: number; max: number }
  // Schemas for entity types (cards, pieces, tiles…)
  entityTypes: Record<string, EntityTypeDefinition>
  // Rows loaded from YAML tables (cards/*.yaml, etc.) via the entity schema
  entityTemplates: EntityTemplate[]
  // All named spaces
  spaceDefinitions: Space[]
  // All named stats
  statDefinitions: StatDefinition[]
  // All named rules with defaults
  ruleDefinitions: Rule[]
  // Free-form `constants:` section: rule numbers, label tables, thresholds
  constants?: Record<string, unknown>
  // The top-level flow
  flow: import('./concepts.js').Flow
  // Named subflows started via `start(subflow, name, …)`
  subflows: Record<string, SubflowDefinition>
  // Named windows
  windowDefinitions: Window[]
  // Named deal templates
  dealDefinitions: Deal[]
  // Game-level triggers active for the entire game
  triggers: Trigger[]
  // `mode: cooperative` — one shared outcome (win = everyone, lose = no winner).
  mode?: 'competitive' | 'cooperative'
  // Optional spatial topology. Absent for non-board games (DECISIONS.md D22).
  board?: Board
  // Optional storyteller / npc actor (DECISIONS.md D23).
  storyteller?: Storyteller
  // Extra fields a bot (or player) may see beyond legal actions (DECISIONS.md D20).
  botInfo?: import('./concepts.js').BotInfo
  // Setup effect — run once before the first turn
  setup: import('./concepts.js').Effect
  // End condition — evaluated after every event
  endCondition: import('./concepts.js').Expression
  // Winner determination — evaluated when endCondition is true
  winner: import('./concepts.js').Expression
  /** Game-level constraints (e.g. deny gain_level except from kill). */
  constraints: import('../constraints/types.js').GameConstraint[]
  // Functions that belong to this pack only (BOO-183): a fresh scope per pack
  // load, looked up before the global built-ins. Absent for hand-built defs.
  packFunctions?: import('../primitives/pack-scope.js').PackFunctionScope
}

export interface EntityTypeDefinition {
  type: string
  tags: string[]
  props: Record<string, PropDefinition>
  // For card types: what happens when played (move to discard, equip, etc.)
  playBehavior?: 'one_shot' | 'item' | 'permanent' | 'curse'
  // Triggers and actions that come with every entity of this type
  actions: import('./concepts.js').Action[]
  triggers: Trigger[]
  // YAML table sources declared on this type in game.yaml
  tables?: EntityTableSource[]
}

/** One row from a YAML list table, validated against an entity type schema. */
export interface EntityTemplate {
  id: string
  /** Entity type name from game.yaml (e.g. `card`). */
  type: string
  tags: string[]
  copies: number
  props: Record<string, unknown>
}

export interface EntityTableSource {
  file: string
  defaults?: Record<string, unknown>
}

export interface PropDefinition {
  type: 'number' | 'string' | 'boolean' | 'entity_ref' | 'expression' | 'list' | 'object'
  default?: unknown
  required?: boolean
}

export interface StatDefinition {
  id: string
  base: number | import('./concepts.js').Expression
  min?: number
  max?: number
}

// ---------------------------------------------------------------------------
// Runtime state — the authoritative "god view"
// ---------------------------------------------------------------------------

export interface GameState {
  gameId: string
  definitionId: string
  seed: string                       // seeded RNG seed for replay (DECISIONS.md D7)

  players: Player[]
  entities: Map<string, Entity>      // all entities keyed by id
  spaces: Map<string, SpaceState>    // runtime state of each space

  // Active modifiers — applied when computing stats
  modifiers: Modifier[]

  // Active rule overrides
  ruleOverrides: RuleOverride[]

  // Flow position
  flowState: FlowState

  // Open windows
  openWindows: ActiveWindow[]

  // Active deals
  activeDeals: ActiveDeal[]

  // Append-only event log
  log: GameEvent[]

  // Decision log for replay (DECISIONS.md D7)
  decisionLog: DecisionLogEntry[]

  // Pending decision (at most one at a time, per step)
  pendingDecision: DecisionRequest | null

  // If the game is over
  ended: boolean
  /** Tagged outcome; null while in progress or on a shared loss. */
  winner: Winner | null
}

export interface Player {
  id: string
  name: string
  // human | bot | storyteller (DECISIONS.md D20, D23)
  kind: 'human' | 'bot' | 'storyteller'
  // Seat lifecycle: active in turn order, eliminated but still in game, or out of round
  status: 'active' | 'eliminated' | 'out_of_round'
}

export interface SpaceState {
  id: string
  // Ordered list of entity ids in this space (order matters for decks)
  entities: string[]
}

export interface RuleOverride {
  ruleId: string
  value: import('./concepts.js').RuleValue
  source: string
  scope: string
}

export interface FlowState {
  phase: string
  round: number         // round counter (full cycle of seats)
  turn: number          // absolute turn counter since game start
  activePlayer: string  // player id, or 'all' for simultaneous steps
  stepIndex: number
  /** +1 clockwise, −1 counter-clockwise. Mutable (Hue reverse). */
  direction: number
  /** Pending seats to skip on the next advance (Hue skip / +2). */
  skips: number
  /**
   * When set, each turn advance decrements this counter; at ≤0 the game ends
   * (Rail last-round: a finite number of remaining seats).
   */
  remainingTurns?: number
  /** Completed iterations of the current `repeat:` step (absent = 0). */
  stepRepeat?: number
  subflow: SubflowState | null
}

export interface SubflowState {
  id: string
  args: Record<string, unknown>
  stepIndex: number
  /** Parent step index to resume after the subflow ends. */
  resumeStepIndex: number
}

export interface ActiveWindow {
  windowId: string
  openedAt: number      // logical clock tick
  passCount: number     // how many players have passed since last action
  passedPlayers: string[]
  // Position on the LIFO stack; highest index resolves first (DECISIONS.md D21).
  stackIndex: number
  // Seats that may act or pass in this frame, in priority order.
  eligible: string[]
  // Seat that currently holds priority (must act or pass next).
  priority: string
  // Close rule copied from the window definition at open time.
  closesWhen: import('./concepts.js').WindowClose
}

export interface ActiveDeal {
  dealId: string
  from: string
  to: string
  terms: unknown[]
  proposedAt: number
}

// ---------------------------------------------------------------------------
// Player view — what a client receives (hidden information removed)
// ---------------------------------------------------------------------------

export interface PlayerView {
  forPlayer: string           // the player this view is for

  players: PlayerViewPlayer[]
  spaces: Record<string, SpaceView>   // keyed by space id
  /** Cards this player was shown by a `reveal` (their own private memory of it). */
  revealed: RevealedView[]
  openWindows: string[]               // window ids currently open
  pendingDecision: DecisionRequest | null   // null if it's not this player's turn to decide
  flowState: FlowState
  ended: boolean
  winner: Winner | null
}

export interface PlayerViewPlayer {
  id: string
  name: string
  // Stats are always visible (unless hidden by a game rule — OQ: not yet modeled)
  stats: Record<string, number>
}

/** One thing a `reveal` showed this player, frozen as it was at the time. */
export interface RevealedView {
  entity: string
  /** Space the entity was in when revealed. */
  space: string
  type: string
  props: Record<string, unknown>
  /** Flow turn counter when it happened. */
  turn: number
}

export interface SpaceView {
  id: string
  // If visibility is 'hidden' for this player: only count and type tags are shown
  entities: SpaceViewEntity[]
  count: number
}

export interface SpaceViewEntity {
  id: string
  // Full props if visible to this player, redacted props if hidden
  revealed: boolean
  props: Record<string, unknown>   // empty if hidden, full if visible
  type: string                     // always revealed (the back of a card shows its type)
  owner?: string | null            // who holds it (a claimed route marker, a card in a hand)
}
