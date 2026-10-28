/**
 * Tagged outcome of a finished game.
 * Null on GameState / DriveResult means the game is still in progress, or
 * ended with no winner (shared loss). Draw is an explicit kind.
 */

export type Winner =
  | { kind: 'player'; ids: string[] }
  | { kind: 'all' }
  | { kind: 'team'; ids: string[] }
  | { kind: 'draw' }

export function playerWinner(...ids: string[]): Winner {
  return { kind: 'player', ids }
}

export function allWinner(): Winner {
  return { kind: 'all' }
}

export function teamWinner(...ids: string[]): Winner {
  return { kind: 'team', ids }
}

export function drawWinner(): Winner {
  return { kind: 'draw' }
}

/** First seat id for a single-player win, else null. */
export function winnerSeatId(winner: Winner | null | undefined): string | null {
  if (!winner) return null
  if (winner.kind === 'player' && winner.ids.length > 0) return winner.ids[0]!
  return null
}

type WinnerKind = Winner['kind']

const formatStrategies: Record<
  WinnerKind,
  (winner: Winner, nameOf: (id: string) => string) => string
> = {
  all: () => 'all',
  draw: () => 'draw',
  team: (winner, nameOf) => {
    const ids = winner.kind === 'team' ? winner.ids : []
    return `team:${ids.map(nameOf).join(',')}`
  },
  player: (winner, nameOf) => {
    const ids = winner.kind === 'player' ? winner.ids : []
    return ids.map(nameOf).join(',') || '—'
  },
}

/** Compact label for logs / survey tables. */
export function formatWinner(
  winner: Winner | null | undefined,
  nameOf: (id: string) => string = (id) => id,
): string {
  if (!winner) return '—'
  const strategy = formatStrategies[winner.kind]
  if (!strategy) throw new Error(`No format strategy for winner kind ${winner.kind}`)
  return strategy(winner, nameOf)
}
