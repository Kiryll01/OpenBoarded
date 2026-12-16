/**
 * @boardsmith/core
 *
 * Entry point. Re-exports the public surface of the engine.
 */

import './primitives/builtins.js'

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
export { loadGameYaml, loadGameYamlSync, loadGameYamlText, isLoadError } from './loader.js'
export type { LoadResult, LoadError, LoadGameOptions } from './loader.js'
export {
  loadYamlTable,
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

export { loadPack, PackError, runPackScripts } from './pack/load.js'
export type { LoadedPack, PackManifest } from './pack/load.js'

// --- Pack script sandbox (QuickJS lockdown, BOO-185) ------------------------

export { QuickJsBox, SandboxError, DEFAULT_SANDBOX_LIMITS } from './sandbox/quickjs.js'
export type { SandboxLimits, SandboxErrorKind } from './sandbox/quickjs.js'
export { PackSandbox, transpileForSandbox, BASE_FACADE_MODULE } from './sandbox/pack-sandbox.js'
export type {
  PackSandboxOptions,
  SandboxRegister,
  SandboxRegistrationKind,
} from './sandbox/pack-sandbox.js'
export { loadPackScriptsSandboxed } from './sandbox/load.js'
export type { SandboxedPackScripts, LoadPackScriptsOptions } from './sandbox/load.js'
export { loadSandboxedPackRuntime } from './sandbox/pack-runtime.js'
export type { SandboxPackRuntime, SandboxCreateGameOptions } from './sandbox/pack-runtime.js'
export { registerIntoGlobalRegistry, sandboxRegisteredRules } from './sandbox/api.js'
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

export { FlowGame, createFlowGame, parseFlowSection, parseSubflowsSection, loadFlowGameYamlText, attachFlow } from './flow/index.js'
export { createGameFromPack, loadPackDefinition } from './flow/index.js'
export type { FlowGameOptions, WindowActionContext, CreateGameFromPackOptions } from './flow/index.js'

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
