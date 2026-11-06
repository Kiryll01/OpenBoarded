/**
 * Rule authoring API (BOO-184): typed, pure helpers for pack TypeScript.
 *
 * - {@link defineRule} declares a pure rule function (marked `pure: true`).
 * - {@link createRuleContext} builds the read-only context from plain data.
 * - The helpers are the TypeScript counterpart of the query primitives.
 */

export { defineRule } from './define-rule.js'
export type { RuleDefinition, RuleOptions } from './define-rule.js'

export { createRuleContext, PurityError } from './context.js'
export type { RuleContext, RuleContextInput, RuleView } from './context.js'

export {
  boardTopology,
  asSpaceId,
  asEdges,
  boardTiles,
  boardEdges,
  boardVertices,
  neighbors,
  adjacentTiles,
  adjacentVertices,
  adjacentEdges,
  boardDistance,
  edgeEnds,
  edgeProp,
  matchesSelector,
  entitiesAtSpace,
  zone,
  zones,
  contents,
  isEmpty,
  entities,
  entitiesAt,
  occupied,
  ownerAt,
  spaceOf,
  ownedBy,
  where,
  propOf,
  typeProp,
  typeDefaults,
  plainProps,
  templateRecord,
  templates,
  seatRecord,
  seatsWithStatus,
  parseSeatStatus,
  players,
  ruleValue,
  round,
  paymentGroups,
  canPay,
} from './helpers.js'
export type {
  PaymentGroup,
  PaymentGroups,
  PaymentQuery,
  SeatRecord,
  SeatStatus,
} from './helpers.js'
