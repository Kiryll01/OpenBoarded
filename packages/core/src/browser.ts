/**
 * @boardsmith/core/browser
 *
 * Browser entry (BOO-336): the engine without file loading and without the
 * pack-script sandbox. Nothing reachable from here imports `node:*`,
 * `typescript` or `quickjs-emscripten` (checked by browser.test.ts), so a
 * bundler needs no stand-ins. Games are created from text or a definition in
 * memory: `loadFlowGameYamlText(text, 'game.yaml', { files: memoryFiles({...}) })`.
 * The Node entry (`@boardsmith/core`, index.ts) re-exports all of this.
 */

import './primitives/builtins.js'
import './flow/primitives.js'

// --- Types ----------------------------------------------------------------

export type {
  Entity,
  Space,
  Stat,
  Rule,
  Flow,
  Phase,
  Step,
  SubflowDefinition,
  Action,
  Effect,
  EffectNode,
  PrimitiveCall,
  Identifier,
  Lambda,
  Window,
  Deal,
  Trigger,
  Board,
  BoardKind,
  BoardLayout,
  BoardNode,
  BoardEdge,
  Storyteller,
  StorytellerFlow,
  StorytellerPolicy,
  BotInfo,
} from './types/concepts.js'

export type {
  EntityTemplate,
  EntityTableSource,
  EntityTypeDefinition,
  FlowState,
  GameDefinition,
  GameState,
  PlayerView,
  PropDefinition,
  RevealedView,
  StatDefinition,
  Winner,
} from './types/state.js'

export {
  allWinner,
  drawWinner,
  formatWinner,
  playerWinner,
  teamWinner,
  winnerSeatId,
} from './types/winner.js'

export type {
  DecisionRequest,
  DecisionAnswer,
  DecisionKind,
  DecisionOption,
} from './types/decisions.js'

export type {
  GameEvent,
} from './types/events.js'

export type {
  LoadDiagnostic,
} from './types/diagnostics.js'

// --- Engine ---------------------------------------------------------------

export {
  createEngine,
  createSandbox,
} from './engine.js'

export type { Engine, EngineResult, SandboxSpec } from './engine.js'

// --- Primitives (public registry) -----------------------------------------

export {
  definePrimitive,
  getPrimitive,
  listPrimitives,
} from './primitives/registry.js'
export type {
  ParamSchema,
  ParamType,
  PrimitiveContext,
  PrimitiveDef,
} from './primitives/registry.js'

// Per-pack function scopes (BOO-183): pack scripts register here, never globally.
export {
  createPackFunctionScope,
  listVisiblePrimitives,
  registerPackFunction,
  resolvePrimitive,
} from './primitives/pack-scope.js'
export type { PackFunctionScope } from './primitives/pack-scope.js'

export { registerBuiltins } from './primitives/builtins.js'
export { skip, reverse, lastRound } from './primitives/turn.js'

// --- Rule authoring (public API, BOO-184) -----------------------------------
//
// defineRule declares a pure, named rule function whose read-only context is
// plain data in, plain data out (sandboxable, BOO-185). The helpers are the
// TypeScript counterpart of the built-in query primitives — one
// implementation shared by both.

export { defineRule, createRuleContext, PurityError } from './rules/index.js'
export type {
  RuleDefinition,
  RuleOptions,
  RuleContext,
  RuleContextInput,
  RuleView,
} from './rules/index.js'
export {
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
  templates,
  players,
  ruleValue,
  round,
  paymentGroups,
  canPay,
} from './rules/index.js'
export type {
  PaymentGroup,
  PaymentGroups,
  PaymentQuery,
  SeatRecord,
  SeatStatus,
} from './rules/index.js'

// --- Parse / check / load -------------------------------------------------

export { parseEffect, parseExpression, ParseError } from './parser/index.js'
export {
  checkEffect,
  checkPackFunctions,
  registerEffectCheckStrategy,
  registerTypeCompatibility,
} from './checker/index.js'
export type { EffectCheckContext, TypeCompatibilityStrategy } from './checker/index.js'
export { registerEffectStrategy } from './interpreter/index.js'
export { registerEventStrategy } from './events/index.js'
export type { EventStrategy } from './events/index.js'
export { loadGameYamlText, isLoadError } from './loader.js'
export { memoryFiles, installFileAccess } from './files.js'
export type { FileAccess } from './files.js'
export type { LoadResult, LoadError, LoadGameOptions } from './loader.js'
export {
  parseYamlTable,
  rowToTemplate,
  titleFromId,
  TableLoadError,
} from './table/index.js'
export type { TableSchema, LoadTableOptions } from './table/index.js'
export {
  compileCardEffect,
  COMPILED_EFFECT_KEY,
  COMPILED_BAD_STUFF_KEY,
  COMPILED_ON_PLAY_KEY,
} from './effects/compile.js'
export { limitStat } from './stats.js'
export { computeStat, getStat, applyEntityModifiers, removeEntityModifiers } from './stats.js'
export { emptyDefinition } from './definition.js'
export { constantAt, ConstantError } from './constants.js'
export { SeededRng } from './rng.js'
export { ENGINE_VERSION } from './version.js'

export { satisfies as versionSatisfies, parseVersion } from './pack/semver.js'

export {
  BotController,
  ScriptController,
  drive,
  driveSync,
  driveUntil,
  legalActionBot,
} from './play/session.js'
export type {
  Controller,
  DriveHooks,
  DriveResult,
  Playable,
} from './play/session.js'

export { hasBot, hasStoryteller, botFor, controllerFor } from './play/actors.js'
export type { Decider, Bot, StorytellerBrain, Seated, HasBot, HasStoryteller } from './play/actors.js'
export { undoLastAction, isUndoable } from './play/undo.js'
export { AnswerRefusedError, checkAnswer } from './decision-check.js'

export {
  GeneratorGame,
  matchOption,
  option,
} from './play/generator.js'
export type {
  GeneratorGameOptions,
  Seat,
  SessionState,
} from './play/generator.js'

export { FlowGame, createFlowGame } from './flow/game.js'
export type { FlowGameOptions, WindowActionContext } from './flow/game.js'
export { parseFlowSection, parseSubflowsSection } from './flow/parse.js'
export { loadGameYamlText as loadFlowGameYamlText, attachFlow } from './flow/load.js'

// --- Save and load (BOO-336) -------------------------------------------------

export {
  RecordedGame,
  recordGame,
  loadSave,
  checkSave,
  rulesFingerprint,
  canonicalJson,
  SaveRefusedError,
  SAVE_FORMAT,
  SAVE_VERSION,
} from './save/save.js'
export type { GameSave, RecordGameOptions, LoadSaveOptions, SaveRefusalKind } from './save/save.js'

export {
  pushWindow,
  popWindow,
  topWindow,
  nextEligible,
  recordPass,
  recordAction,
  isWindowComplete,
  registerWindowPrimitives,
  resolveWindowAudience,
  parseWindowsSection,
  windowActions,
  isWindowTimed,
  PASS_ACTION_ID,
} from './windows/index.js'
export type { PushWindowParams } from './windows/index.js'

export { buildPlayerView } from './play/view.js'
export { renderPlayerView } from './play/render.js'

export { StorytellerRunner, parseStorytellerSection } from './storyteller/index.js'

export { weightedBot, WeightedBot, pickWeighted, optionWeight, buildBotView } from './bot/index.js'
export type { WeightedBotOptions, BotView } from './bot/index.js'

export { cellIndex, dropInColumn, lineWinner, winningLines } from './board/grid.js'
export { adjacency, connected, longestPath } from './board/graph.js'
export type { UndirectedEdge } from './board/graph.js'
export { Topology, topologyOf } from './board/topology.js'
export type { SpaceKind } from './board/topology.js'
export { parseBoardSection } from './board/parse.js'
export { boardTopology, registerBoardPrimitives } from './board/primitives.js'

export { evaluateEndCondition, normalizeWinner } from './end-condition/evaluate.js'
export type { EndConditionCtx } from './end-condition/evaluate.js'

export { lastAlive } from './play/seating.js'
