import { definePrimitive, getPrimitive } from '@boardsmith/core'

function str(v: unknown): string {
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (v && typeof v === 'object' && 'id' in v) return String((v as { id: unknown }).id)
  throw new Error(`Expected string, got ${typeof v}`)
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v !== '' && Number.isFinite(Number(v))) return Number(v)
  throw new Error(`Expected number, got ${typeof v}`)
}

type Ctx = Parameters<Parameters<typeof definePrimitive>[0]['run']>[0]

// ---------------------------------------------------------------------------
// Shared combat resolution (used by dungeon_kick_door, dungeon_after_door, combat)
// ---------------------------------------------------------------------------

function runCombat(ctx: Ctx, initiator: string, monsterId: string, winLevel: number): void {
  const monster = ctx.state.entities.get(monsterId)
  if (!monster) return

  const monsterLevel = Number(monster.props['level'] ?? 1)
  const monsterTreasures = Number(monster.props['treasures'] ?? 1)
  const monsterLevels = Number(monster.props['levels'] ?? 1)

  const pstateId = `pstate:${initiator}`
  const heroBaseLevel = ctx.getStat('level', pstateId)
  const equippedIds = ctx.state.spaces.get(`equipped:${initiator}`)?.entities ?? []
  const itemBonus = equippedIds.reduce((sum, id) => {
    return sum + Number(ctx.state.entities.get(id)?.props['bonus'] ?? 0)
  }, 0)
  let heroPower = heroBaseLevel + itemBonus

  ctx.emit({
    type: 'custom:combat_started',
    payload: { initiator, monster: monsterId, heroPower, monsterLevel },
  })

  // Interference: each other player may help hero, help monster, or pass.
  for (const other of ctx.state.players) {
    if (other.id === initiator) continue
    const choice = String(
      ctx.ask({
        type: 'decision',
        player: other.id,
        kind: 'chooseOne',
        prompt: `${other.id}: interfere in ${initiator}'s combat?`,
        options: [
          { value: 'help_hero', label: `Help ${initiator} (+2)` },
          { value: 'help_monster', label: 'Help monster (+2)' },
          { value: 'pass', label: 'Pass' },
        ],
      }) ?? 'pass',
    )
    if (choice === 'help_hero') heroPower += 2
    if (choice === 'help_monster') heroPower -= 2
    ctx.emit({ type: 'custom:interference', payload: { player: other.id, choice, initiator } })
  }

  const heroWins = heroPower >= monsterLevel

  if (heroWins) {
    for (let i = 0; i < monsterTreasures; i++) {
      const tDeck = ctx.state.spaces.get('treasure_deck')
      if (tDeck && tDeck.entities.length > 0) {
        const tid = tDeck.entities[0]!
        ctx.emit({ type: 'entity_moved', payload: { entity: tid, from: 'treasure_deck', to: `hand:${initiator}` } })
      }
    }
    // Kill-only level gain: kills can reach winLevel, other sources cannot.
    const heroLevel = ctx.getStat('level', pstateId)
    const gain = Math.min(heroLevel + monsterLevels, winLevel) - heroLevel
    if (gain > 0) {
      ctx.emit({
        type: 'stat_modified',
        payload: {
          modifier: {
            id: `mod_kill_${ctx.state.modifiers.length + 1}`,
            statId: 'level',
            target: pstateId,
            layer: 'add' as const,
            value: gain,
            source: 'kill',
            scope: { type: 'permanent' as const },
          },
          target: pstateId,
          stat: 'level',
          amount: gain,
        },
      })
    }
    ctx.emit({ type: 'entity_moved', payload: { entity: monsterId, from: monster.space, to: 'door_discard' } })
    ctx.emit({ type: 'custom:combat_won', payload: { initiator, monster: monsterId, levels: monsterLevels, treasures: monsterTreasures } })

    const finalLevel = ctx.getStat('level', pstateId)
    if (finalLevel >= winLevel) {
      ctx.emit({ type: 'game_ended', payload: { winner: initiator } })
    }
  } else {
    const fleeBonus = equippedIds.reduce((sum, id) => {
      return sum + Number(ctx.state.entities.get(id)?.props['flee'] ?? 0)
    }, 0)
    const roll = ctx.randomInt(1, 6)
    const escaped = roll + fleeBonus >= 5
    ctx.emit({ type: 'entity_moved', payload: { entity: monsterId, from: monster.space, to: 'door_discard' } })
    if (escaped) {
      ctx.emit({ type: 'custom:combat_escaped', payload: { initiator, monster: monsterId, roll } })
    } else {
      ctx.emit({ type: 'custom:combat_caught', payload: { initiator, monster: monsterId, roll } })
      if (monster.props['bad_stuff']) {
        ctx.emit({ type: 'custom:bad_stuff_applied', payload: { player: initiator, effect: monster.props['bad_stuff'] } })
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Public registration
// ---------------------------------------------------------------------------

export function registerDungeonPrimitives(opts: { winLevel?: number } = {}): void {
  const WIN_LEVEL = opts.winLevel ?? 10
  const HAND_LIMIT = 5

  // ── dungeon_deal_each(from, n) ───────────────────────────────────────────
  if (!getPrimitive('dungeon_deal_each')) {
    definePrimitive({
      name: 'dungeon_deal_each',
      params: {
        from: { type: { kind: 'space' } },
        n: { type: { kind: 'number' } },
      },
      returns: { kind: 'any' },
      run(ctx, args) {
        const from = str(args['from'])
        const n = num(args['n'])
        for (let i = 0; i < n; i++) {
          for (const player of ctx.state.players) {
            const space = ctx.state.spaces.get(from)
            if (!space || space.entities.length === 0) break
            const entityId = space.entities[0]
            if (!entityId) break
            ctx.emit({ type: 'entity_moved', payload: { entity: entityId, from, to: `hand:${player.id}` } })
          }
        }
        ctx.emit({ type: 'custom:dungeon_dealt', payload: { deck: from, n, players: ctx.state.players.length } })
        return null
      },
    })
  }

  // ── dungeon_prep() ───────────────────────────────────────────────────────
  if (!getPrimitive('dungeon_prep')) {
    definePrimitive({
      name: 'dungeon_prep',
      params: {},
      returns: { kind: 'any' },
      isPausePoint: true,
      run(ctx) {
        const actor = ctx.actor
        // Reset "fought this turn" token at start of prep.
        const tokenId = `turn_token:${actor}`
        const tokenEntity = ctx.state.entities.get(tokenId)
        if (tokenEntity && tokenEntity.space === `fought:${actor}`) {
          ctx.emit({ type: 'entity_moved', payload: { entity: tokenId, from: `fought:${actor}`, to: `ready:${actor}` } })
        }

        for (;;) {
          const handIds = ctx.state.spaces.get(`hand:${actor}`)?.entities ?? []
          const options: Array<{ value: string; label: string }> = []

          for (const id of handIds) {
            const card = ctx.state.entities.get(id)
            if (!card) continue
            const type = String(card.props['type'] ?? '')
            const name = String(card.props['name'] ?? id)
            if (type === 'item' || type === 'one_shot') {
              options.push({ value: `equip:${id}`, label: `Equip ${name}` })
            }
            if (type === 'race') {
              options.push({ value: `play_race:${id}`, label: `Play race: ${name}` })
            }
            if (type === 'class') {
              options.push({ value: `play_class:${id}`, label: `Play class: ${name}` })
            }
            if (type === 'go_up_a_level') {
              options.push({ value: `go_up:${id}`, label: `Use: ${name}` })
            }
          }
          options.push({ value: 'done', label: 'Done — kick the door' })

          const choice = String(
            ctx.ask({
              type: 'decision',
              player: actor,
              kind: 'chooseOne',
              prompt: `${actor}: prep — play cards or kick the door`,
              options,
            }) ?? 'done',
          )

          if (choice === 'done') break

          if (choice.startsWith('equip:')) {
            const cardId = choice.slice('equip:'.length)
            ctx.emit({ type: 'entity_moved', payload: { entity: cardId, from: `hand:${actor}`, to: `equipped:${actor}` } })
            ctx.emit({ type: 'custom:card_equipped', payload: { player: actor, card: cardId } })
          } else if (choice.startsWith('play_race:') || choice.startsWith('play_class:')) {
            const prefix = choice.startsWith('play_race:') ? 'play_race:' : 'play_class:'
            const cardId = choice.slice(prefix.length)
            ctx.emit({ type: 'entity_moved', payload: { entity: cardId, from: `hand:${actor}`, to: `identity:${actor}` } })
            ctx.emit({ type: 'custom:identity_changed', payload: { player: actor, card: cardId } })
          } else if (choice.startsWith('go_up:')) {
            const cardId = choice.slice('go_up:'.length)
            const pstateId = `pstate:${actor}`
            // Kill-only constraint: go_up_a_level cannot reach WIN_LEVEL.
            const level = ctx.getStat('level', pstateId)
            ctx.emit({ type: 'entity_moved', payload: { entity: cardId, from: `hand:${actor}`, to: 'door_discard' } })
            if (level < WIN_LEVEL - 1) {
              ctx.emit({
                type: 'stat_modified',
                payload: {
                  modifier: {
                    id: `mod_goup_${ctx.state.modifiers.length + 1}`,
                    statId: 'level',
                    target: pstateId,
                    layer: 'add' as const,
                    value: 1,
                    source: 'go_up',
                    scope: { type: 'permanent' as const },
                  },
                  target: pstateId,
                  stat: 'level',
                  amount: 1,
                },
              })
            }
          }
        }

        ctx.emit({ type: 'custom:prep_done', payload: { player: actor } })
        return null
      },
    })
  }

  // ── dungeon_kick_door() ──────────────────────────────────────────────────
  if (!getPrimitive('dungeon_kick_door')) {
    definePrimitive({
      name: 'dungeon_kick_door',
      params: {},
      returns: { kind: 'any' },
      isPausePoint: true,
      run(ctx) {
        const actor = ctx.actor
        const deckSpace = ctx.state.spaces.get('door_deck')
        if (!deckSpace || deckSpace.entities.length === 0) return null

        const cardId = deckSpace.entities[0]!
        ctx.emit({ type: 'entity_moved', payload: { entity: cardId, from: 'door_deck', to: 'limbo' } })

        const card = ctx.state.entities.get(cardId)
        const cardType = String(card?.props['type'] ?? '')
        ctx.emit({ type: 'custom:kick_door', payload: { player: actor, card: cardId, cardType } })

        if (cardType === 'monster') {
          const tokenId = `turn_token:${actor}`
          const tok = ctx.state.entities.get(tokenId)
          if (tok && tok.space === `ready:${actor}`) {
            ctx.emit({ type: 'entity_moved', payload: { entity: tokenId, from: `ready:${actor}`, to: `fought:${actor}` } })
          }
          runCombat(ctx, actor, cardId, WIN_LEVEL)
        } else if (cardType === 'curse') {
          ctx.emit({ type: 'custom:curse_applied', payload: { player: actor, card: cardId } })
          ctx.emit({ type: 'entity_moved', payload: { entity: cardId, from: 'limbo', to: 'door_discard' } })
        } else {
          ctx.emit({ type: 'entity_moved', payload: { entity: cardId, from: 'limbo', to: `hand:${actor}` } })
        }

        return null
      },
    })
  }

  // ── dungeon_after_door() ─────────────────────────────────────────────────
  if (!getPrimitive('dungeon_after_door')) {
    definePrimitive({
      name: 'dungeon_after_door',
      params: {},
      returns: { kind: 'any' },
      isPausePoint: true,
      run(ctx) {
        const actor = ctx.actor
        // Skip if already fought this turn.
        if ((ctx.state.spaces.get(`fought:${actor}`)?.entities.length ?? 0) > 0) return null

        const handIds = ctx.state.spaces.get(`hand:${actor}`)?.entities ?? []
        const monstersInHand = handIds.filter(
          (id) => ctx.state.entities.get(id)?.props['type'] === 'monster',
        )

        const options: Array<{ value: string; label: string }> = []
        for (const mId of monstersInHand) {
          const name = String(ctx.state.entities.get(mId)?.props['name'] ?? mId)
          options.push({ value: `lft:${mId}`, label: `Look for trouble: fight ${name}` })
        }
        options.push({ value: 'loot', label: 'Loot the room' })
        options.push({ value: 'pass', label: 'Pass' })

        const choice = String(
          ctx.ask({
            type: 'decision',
            player: actor,
            kind: 'chooseOne',
            prompt: `${actor}: after-door — look for trouble, loot, or pass`,
            options,
          }) ?? 'pass',
        )

        if (choice.startsWith('lft:')) {
          const monsterId = choice.slice('lft:'.length)
          const tokenId = `turn_token:${actor}`
          const tok = ctx.state.entities.get(tokenId)
          if (tok && tok.space === `ready:${actor}`) {
            ctx.emit({ type: 'entity_moved', payload: { entity: tokenId, from: `ready:${actor}`, to: `fought:${actor}` } })
          }
          ctx.emit({ type: 'entity_moved', payload: { entity: monsterId, from: `hand:${actor}`, to: 'limbo' } })
          ctx.emit({ type: 'custom:look_for_trouble', payload: { player: actor, monster: monsterId } })
          runCombat(ctx, actor, monsterId, WIN_LEVEL)
        } else if (choice === 'loot') {
          const deck = ctx.state.spaces.get('door_deck')
          if (deck && deck.entities.length > 0) {
            const cid = deck.entities[0]!
            ctx.emit({ type: 'entity_moved', payload: { entity: cid, from: 'door_deck', to: `hand:${actor}` } })
            ctx.emit({ type: 'custom:looted_room', payload: { player: actor, card: cid } })
          }
        } else {
          ctx.emit({ type: 'custom:after_door_pass', payload: { player: actor } })
        }

        return null
      },
    })
  }

  // ── dungeon_charity() ────────────────────────────────────────────────────
  if (!getPrimitive('dungeon_charity')) {
    definePrimitive({
      name: 'dungeon_charity',
      params: {},
      returns: { kind: 'any' },
      isPausePoint: true,
      run(ctx) {
        const actor = ctx.actor
        const getHand = (): string[] => ctx.state.spaces.get(`hand:${actor}`)?.entities ?? []

        while (getHand().length > HAND_LIMIT) {
          const hand = getHand()
          const opponents = ctx.state.players.filter((p) => p.id !== actor)
          const actorLevel = ctx.getStat('level', `pstate:${actor}`)
          const lowestOppLevel = opponents.length === 0
            ? WIN_LEVEL + 1
            : opponents.reduce(
                (min, p) => Math.min(min, ctx.getStat('level', `pstate:${p.id}`)),
                WIN_LEVEL + 1,
              )
          const actorIsLowest = actorLevel <= lowestOppLevel || opponents.length === 0

          const chosen = String(
            ctx.ask({
              type: 'decision',
              player: actor,
              kind: 'chooseOne',
              prompt: actorIsLowest
                ? `${actor}: discard a card (over hand limit of ${HAND_LIMIT})`
                : `${actor}: give a card to a lower-level player`,
              options: hand.map((id) => ({
                value: id,
                label: String(ctx.state.entities.get(id)?.props['name'] ?? id),
              })),
            }) ?? hand[0] ?? '',
          )

          if (!chosen) break

          if (actorIsLowest) {
            ctx.emit({ type: 'entity_moved', payload: { entity: chosen, from: `hand:${actor}`, to: 'door_discard' } })
          } else {
            const receiver = opponents.find(
              (p) => ctx.getStat('level', `pstate:${p.id}`) === lowestOppLevel,
            )
            ctx.emit({
              type: 'entity_moved',
              payload: { entity: chosen, from: `hand:${actor}`, to: receiver ? `hand:${receiver.id}` : 'door_discard' },
            })
          }
        }

        ctx.emit({ type: 'custom:charity_done', payload: { player: actor } })
        return null
      },
    })
  }

  // ── combat(initiator, monster) ───────────────────────────────────────────
  // Pack primitive wrapping dungeon combat (callable directly from YAML).
  if (!getPrimitive('combat')) {
    definePrimitive({
      name: 'combat',
      params: {
        initiator: { type: { kind: 'string' } },
        monster: { type: { kind: 'string' } },
      },
      returns: { kind: 'any' },
      isPausePoint: true,
      run(ctx, args) {
        runCombat(ctx, str(args['initiator']), str(args['monster']), WIN_LEVEL)
        return null
      },
    })
  }
}
