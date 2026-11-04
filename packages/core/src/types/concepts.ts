/**
 * The ten core concepts (DECISIONS.md D3).
 *
 * These are the *type-level* shapes. No logic here — just structure.
 * Every game, regardless of genre, is described only in these terms.
 */

// ---------------------------------------------------------------------------
// 1. Entity — anything that exists in a game
// ---------------------------------------------------------------------------

export interface Entity {
  id: string
  type: string             // e.g. 'card', 'piece', 'tile', 'player'
  tags: string[]           // e.g. ['monster', 'undead']
  props: Record<string, unknown>  // arbitrary key-value data (cost, level, vp, …)
  space: string            // current space id
  owner: string | null     // player id, or null for neutral/shared
}

// ---------------------------------------------------------------------------
// 2. Space — where entities live
// ---------------------------------------------------------------------------

export interface Space {
  id: string
  type: SpaceType
  capacity: number | 'unlimited'
  visibility: SpaceVisibility
  // An expression (parsed from YAML) that gates what can enter this space.
  // Evaluated by the checker at load time, and by the engine at runtime.
  accepts: Expression | null
  // For per-player spaces: which player this space belongs to.
  owner: string | null
  // When set, one copy of this space exists per player / board cell.
  per?: 'player' | 'board_position' | null
  // When this deck is empty, `draw` reshuffles entities from this space into it.
  refillFrom?: string | null
  // Named slot capacities (e.g. equipped headgear/armor/hands).
  slots?: Record<string, number>
}

export type SpaceType =
  | 'deck'       // ordered, draw from top/bottom
  | 'hand'       // unordered, owned by a player
  | 'pile'       // unordered, shared
  | 'slot'       // holds exactly one entity (equipment slot, board position)
  | 'zone'       // free-form region (a hand's worth of slots, a board area)
  | 'vertex'     // graph node — used for hex/grid/network boards
  | 'edge'       // graph connection — roads, routes
  | 'face'       // graph cell — tiles, hexes

export type SpaceVisibility =
  | 'public'         // all players see identity
  | 'hidden'         // no player sees identity (only count / type)
  | 'owner'          // only the owning player sees identity

// ---------------------------------------------------------------------------
// 3. Stat — a computed value
// ---------------------------------------------------------------------------

export interface Stat {
  id: string
  // Base value: a literal number or an expression.
  base: number | Expression
  // Active modifiers applied in layering order: set → add → multiply → clamp.
  modifiers: Modifier[]
  // Derived value — computed, never stored. Access via engine.getStat().
}

export interface Modifier {
  id: string
  statId: string
  target: string       // entity or player id the modifier applies to
  layer: 'set' | 'add' | 'multiply' | 'clamp'
  value: number | Expression
  source: string       // entity id that applied this modifier
  scope: ModifierScope
  // Persistence is per-modifier (DECISIONS.md D24). Defaults: both false.
  persistIfSourceDestroyed?: boolean
  persistOnZoneChange?: boolean
}

export type ModifierScope =
  | { type: 'until_event'; event: string }
  | { type: 'while_condition'; condition: Expression }
  | { type: 'permanent' }

// ---------------------------------------------------------------------------
// 4. Rule — a named, overridable game parameter
// ---------------------------------------------------------------------------

export interface Rule {
  id: string
  // Default value.
  default: RuleValue
  // Per-player or per-entity overrides (e.g. harbors, class cards).
  overrides: RuleOverride[]
}

export type RuleValue = number | string | boolean

export interface RuleOverride {
  value: RuleValue
  scope: string  // e.g. 'owner', 'adjacent_players', 'all'
  source: string // entity id that provides the override
}

// ---------------------------------------------------------------------------
// 5. Flow — hierarchical state machine (game → round → turn → step + subflows)
// ---------------------------------------------------------------------------

export interface Flow {
  // Top-level phases in order.
  phases: Phase[]
}

export interface Phase {
  id: string
  order: TurnOrder
  /** Phase-level setup effect (no seats). Used by setup phases. */
  do: Effect | null
  /** Turn steps from YAML `turn:` — empty for setup-only phases. */
  steps: Step[]
}

export interface Step {
  id: string
  type: StepType
  /** Skip this step when the expression is false. */
  when: Expression | null
  // The effect to run when this step starts, if any.
  do: Effect | null
  // Named legal actions; the interpreter `choose`s among those that pass `when`.
  options: Action[]
  /**
   * Run this step N times in a row (`repeat: rules.actions_per_turn`).
   * Evaluated each time the step is entered; `when` / no legal option ends it early.
   */
  repeat?: Expression
  /**
   * Option id that ends this step. While set, the step is offered again after
   * every other option (build, trade, ...) until the player picks this one.
   */
  repeatUntil?: string
}

/** Named subflow body, started via `start(subflow, name, …)`. */
export interface SubflowDefinition {
  id: string
  steps: Step[]
}

export type StepType =
  | 'single_player'    // only the current player acts
  | 'multi_active'     // several players act simultaneously (e.g. discard on a 7)
  | 'automatic'        // no player input; engine runs the effect and advances

export type TurnOrder =
  | 'clockwise'
  | 'counter_clockwise'
  | 'snake'          // 1→N then N→1, used in setup phases
  | 'initiative'     // sorted by a stat each round
  | 'simultaneous'   // all players at once
  | 'alternating'    // alias of clockwise (common in 2p YAML)

// ---------------------------------------------------------------------------
// 6. Action — something a player can do
// ---------------------------------------------------------------------------

export interface Action {
  id: string
  timing: string       // name of the window where this can be played, or 'always'
  when: Expression | null   // additional condition expression (location gates, etc.)
  cost: Effect | null        // what the player pays to take this action
  effect: Effect | null      // what happens (null = pass / no-op)
  /** Action-level constraints (must_play, source_gated). Empty when none. */
  constraints: import('../constraints/types.js').ActionConstraint[]
  // Opt-in undo (DECISIONS.md D18). Default false: the action cannot be undone.
  undoable?: boolean
  /**
   * Optional hints for the default bot (DECISIONS.md D20). `weight` is an
   * expression (a literal number, or a formula over bindings such as
   * `current_player`) evaluated when the option is offered; higher = likelier.
   */
  bot?: { weight: Expression }
}

/**
 * Pack-declared extras for a bot's richer view (DECISIONS.md D20).
 * Absent = a bot sees exactly what its player sees, plus the legal-action list.
 */
export interface BotInfo {
  /** Extra named values, evaluated per bot with `current_player` = its seat. */
  fields: Record<string, Expression>
  /** Opt-in: the bot's spaces are unredacted (hidden info visible). Default false. */
  revealHidden: boolean
}

// ---------------------------------------------------------------------------
// 7. Effect — a tree of primitives (the AST node)
// ---------------------------------------------------------------------------

// The AST produced by the parser. Each node is a primitive call or a literal.
// See packages/core/src/parser/ for how YAML → EffectNode.
export type Effect = EffectNode

export type EffectNode =
  | PrimitiveCall
  | Literal
  | Identifier
  | Binding
  | Sequence
  | Conditional
  | Lambda

export interface PrimitiveCall {
  kind: 'call'
  name: string
  // Named arguments (`until: combat_end`). Positional args are bound to
  // these names by the checker in primitive-declaration order.
  args: Record<string, EffectNode>
  positional: EffectNode[]
}

export interface Identifier {
  kind: 'ident'
  path: string[]   // `combat.sides` → ['combat', 'sides']
}

export interface Literal {
  kind: 'literal'
  value: string | number | boolean
}

export interface Binding {
  kind: 'bind'
  name: string        // variable name, e.g. 'n'
  value: EffectNode
  then: EffectNode
}

export interface Sequence {
  kind: 'sequence'
  steps: EffectNode[]
}

export interface Conditional {
  kind: 'if'
  condition: EffectNode
  then: EffectNode
  else: EffectNode | null
}

/** `h => getStat(h, strength)` — unevaluated body for query primitives. */
export interface Lambda {
  kind: 'lambda'
  params: string[]
  body: EffectNode
}

// Expression is an alias — expressions are a subset of Effect nodes
// that read state without changing it and return a value.
export type Expression = EffectNode

// ---------------------------------------------------------------------------
// 8. Window — a timing point for interrupt actions
// ---------------------------------------------------------------------------

export interface Window {
  id: string
  // Who may play actions into this window.
  openTo: WindowAudience
  // The window closes when this condition is met.
  closesWhen: WindowClose
  // Which action timings are allowed inside this window.
  allows: string[]
}

// Concurrent windows use an MTG-style LIFO stack (DECISIONS.md D21).
// Playing an action pushes a frame; resolve the top frame first;
// a new action resets the pass count on that frame.

export type WindowAudience =
  | 'current_player'
  | 'all_players'
  | 'opponents'
  | Expression   // a dynamic set

export type WindowClose =
  | 'all_pass'       // everyone passes in a row
  | 'one_pass'       // closes after first pass
  | { type: 'after_n'; n: number }

// ---------------------------------------------------------------------------
// 9. Deal — an offer between players
// ---------------------------------------------------------------------------

export interface Deal {
  id: string
  from: string    // player id or expression
  to: string      // player id or expression
  terms: DealTerm[]
  settlement: DealSettlement
}

export interface DealTerm {
  description: string
  effect: Effect          // what one party gives
  beneficiary: string     // who receives it
}

export type DealSettlement =
  | 'immediately'
  | { type: 'on_event'; event: string }   // e.g. settle when combat ends in a win

// ---------------------------------------------------------------------------
// 10. Trigger — reactive rule
// ---------------------------------------------------------------------------

export interface Trigger {
  id: string
  on: string             // event name to listen for
  when: Expression | null
  // 'instead' replaces the event; plain 'do' runs after it.
  mode: 'after' | 'instead'
  effect: Effect
  source: string         // entity id that owns this trigger
  /**
   * Let this trigger fire again while it is already running (a chain such as
   * outbreak -> neighbours -> outbreak), up to this many nested firings.
   * Absent = the re-entrancy guard blocks it.
   */
  chain?: number
}

// ---------------------------------------------------------------------------
// Board — optional spatial topology (DECISIONS.md D22)
// ---------------------------------------------------------------------------

export type BoardKind = 'hex' | 'grid' | 'graph' | 'vector_tree'

export type BoardLayout =
  | { shape: 'radius'; radius: number }                 // hex: radius(n) -> 3n(n+1)+1 tiles
  | { shape: 'rect'; width: number; height: number }    // hex (offset rows) or grid

export interface BoardNode {
  id: string
  /** vector_tree only: parent node id (root omits it). */
  parent?: string
  /** vector_tree only: custom layout position. */
  x?: number
  y?: number
  /** Any extra author data on the node (color, research, ...). */
  props?: Record<string, unknown>
}

export interface BoardEdge {
  /** Optional author id; defaults to `a-b`. */
  id?: string
  a: string
  b: string
  props?: Record<string, unknown>
}

/**
 * Topology is data declared under `board:` in game.yaml. `vector_tree` is an
 * irregular layout of positioned nodes with parent links. Omit Board entirely
 * for non-spatial games (e.g. 21, Court Whisper, Hue Clash).
 */
export interface Board {
  kind: BoardKind
  /** hex / grid: shape of the tile field. */
  layout?: BoardLayout
  /** grid: 4 (orthogonal, default) or 8 (with diagonals). */
  connectivity?: 4 | 8
  /** graph / vector_tree: explicit nodes (derived from edges when omitted). */
  nodes?: BoardNode[]
  /** graph: explicit edges. */
  edges?: BoardEdge[]
  /** Remaining author data (tile terrain, numbers, ...) kept verbatim for packs. */
  data?: Record<string, unknown>
}

// ---------------------------------------------------------------------------
// Storyteller — NPC / plot actor (DECISIONS.md D23)
// ---------------------------------------------------------------------------

export interface Storyteller {
  id: string
  /** Display name for logs. Defaults to `id`. */
  name?: string
  /**
   * How the storyteller answers decisions its own effects raise (`choose`, …).
   * It is never seated, so it never waits on a human or a bot.
   */
  policy: StorytellerPolicy
  // Trigger flows this actor runs. `npc` is an accepted alias in YAML.
  flows: StorytellerFlow[]
}

export type StorytellerPolicy =
  | { kind: 'random' }
  | {
      kind: 'scripted'
      /** Answers consumed in order (option value or label, or a raw value). */
      script: unknown[]
      /** What to do once the script runs out. */
      fallback: 'first' | 'random'
    }

export interface StorytellerFlow {
  /**
   * Event or flow boundary to listen for: `round_started`, `round_ended`,
   * `turn_started`, `turn_ended`, `phase_started` (aliases: `round_start`,
   * `player_turn_end`, …), or any engine event / `custom:` event name.
   */
  on: string
  chance: number              // 0–100
  /** Extra gate, evaluated with the storyteller as actor. */
  when: Expression | null
  /** Run when the flow fires. Null when `table` is used instead. */
  do: Effect | null
  /** Weighted alternatives: one entry is picked per firing. */
  table?: StorytellerTableEntry[]
}

export interface StorytellerTableEntry {
  weight: number
  do: Effect
}
