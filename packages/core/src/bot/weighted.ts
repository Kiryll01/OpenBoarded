/**
 * Default bot with pack hints (D20).
 *
 * The baseline is `legalActionBot`: pick a legal action. When the pack tags
 * actions with `bot: { weight }`, those weights (carried on `DecisionOption`)
 * bias the pick. With no hints anywhere in the request this IS the legal-action
 * bot, so existing packs and tests behave exactly as before.
 */

import { SeededRng } from '../rng.js'
import type { DecisionOption, DecisionRequest } from '../types/decisions.js'

export interface WeightedBotOptions {
  /** Seeds the bot's own RNG, so a seed fixes every pick. Default `'bot'`. */
  seed?: string
  /**
   * `sample` (default): weighted random pick. `best`: always the highest
   * weight, first one on ties (what a hand-written scoring bot does).
   */
  mode?: 'sample' | 'best'
  /** Weight of options that carry no hint while others do. Default 1. */
  defaultWeight?: number
}

/** The hinted weight of an option, or undefined when the pack gave none. */
export function optionWeight(option: DecisionOption): number | undefined {
  const w = option.weight
  return typeof w === 'number' && Number.isFinite(w) ? Math.max(0, w) : undefined
}

/**
 * Choose one of `options` (already filtered to legal ones) using weights.
 * Returns the first option when none carries a hint or every weight is 0.
 */
export function pickWeighted(
  options: DecisionOption[],
  rng: SeededRng,
  mode: 'sample' | 'best' = 'sample',
  defaultWeight = 1,
): DecisionOption {
  if (options.length === 0) throw new Error('pickWeighted: no options')
  if (!options.some((o) => optionWeight(o) !== undefined)) return options[0]!

  const weights = options.map((o) => optionWeight(o) ?? defaultWeight)
  const total = weights.reduce((a, b) => a + b, 0)
  if (total <= 0) return options[0]!

  if (mode === 'best') {
    let best = 0
    for (let i = 1; i < weights.length; i++) if (weights[i]! > weights[best]!) best = i
    return options[best]!
  }

  let roll = rng.random() * total
  for (let i = 0; i < options.length; i++) {
    if (roll < weights[i]!) return options[i]!
    roll -= weights[i]!
  }
  return options[options.length - 1]!
}

/**
 * Build a bot decision function: legal actions only, biased by `bot.weight`
 * hints when present. Use as `new BotController(weightedBot({ seed }))`.
 * Create one bot per game: it carries RNG state.
 */
export function weightedBot(
  opts: WeightedBotOptions = {},
): (view: unknown, request: DecisionRequest) => unknown {
  const rng = new SeededRng(opts.seed ?? 'bot')
  const mode = opts.mode ?? 'sample'
  const defaultWeight = opts.defaultWeight ?? 1
  return (_view, request) => {
    const options = (request.options ?? []).filter((o) => !o.disabled)
    if (options.length === 0) throw new Error(`No legal actions for: ${request.prompt}`)
    return pickWeighted(options, rng, mode, defaultWeight).value
  }
}
