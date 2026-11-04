/**
 * Decision protocol (DECISIONS.md D6).
 *
 * The engine communicates with players exclusively through this protocol.
 * It has no knowledge of any UI. Any client (terminal, browser, bot) answers.
 */

// ---------------------------------------------------------------------------
// Request: engine → player
// ---------------------------------------------------------------------------

export type DecisionKind =
  | 'chooseOne'      // pick exactly one option from a list
  | 'chooseMany'     // pick min..max options from a list
  | 'chooseCards'    // pick cards from a space
  | 'chooseTarget'   // pick an entity matching a filter
  | 'chooseNumber'   // pick a number in a range
  | 'order'          // arrange a list into a sequence
  | 'confirm'        // yes / no
  | 'pass'           // offer to do nothing (always legal in a window)

export interface DecisionRequest {
  type: 'decision'
  id: string           // unique per game instance, echoed in the answer
  player: string       // player id who must answer
  kind: DecisionKind
  prompt: string       // human-readable question (also used as rulebook text)
  // Kind-specific payload
  options?: DecisionOption[]   // for chooseOne, chooseMany, order
  from?: string                // space id for chooseCards
  filter?: string              // expression string for chooseTarget
  min?: number
  max?: number
  range?: { lo: number; hi: number }   // for chooseNumber
}

export interface DecisionOption {
  value: unknown        // the actual value passed back in DecisionAnswer
  label: string         // display string for terminals / web UI
  disabled?: boolean    // shown but not selectable (for "why can't I" UX)
  reason?: string       // explanation when disabled
  /** Pack-declared bot hint (D20): relative likelihood. Absent = no hint. */
  weight?: number
}

// ---------------------------------------------------------------------------
// Answer: player → engine
// ---------------------------------------------------------------------------

export interface DecisionAnswer {
  type: 'answer'
  id: string          // must match the DecisionRequest id
  player: string      // must match the DecisionRequest player
  value: unknown      // type depends on kind; engine validates at resume time
}
