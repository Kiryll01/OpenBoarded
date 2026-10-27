/**
 * Arrow-key (and clipboard-paste) option picker for the console.
 *
 * Accepts:
 *   - real TTY arrows (CSI and SS3)
 *   - pasted clipboard sequences: ESC [ A/B, unicode ↑↓, "^[[A"
 *   - j/k, w/s
 *   - number keys 1-9
 *   - Enter / Return
 */

export interface MenuOption<T = unknown> {
  value: T
  label: string
  disabled?: boolean
}

export interface MenuKey {
  name: 'up' | 'down' | 'enter' | 'digit' | 'interrupt' | 'other'
  digit?: number
  raw: string
}

export interface MenuState {
  index: number
  selected: boolean
  interrupt: boolean
}

export function parseKeys(chunk: string): MenuKey[] {
  const keys: MenuKey[] = []
  let i = 0
  while (i < chunk.length) {
    const rest = chunk.slice(i)

    const csi = rest.match(/^\x1b\[(?:\d+;)?\d*([ABCD])/ )
    if (csi) {
      keys.push(arrowKey(csi[1]!, rest.slice(0, csi[0].length)))
      i += csi[0].length
      continue
    }
    const ss3 = rest.match(/^\x1bO([ABCD])/)
    if (ss3) {
      keys.push(arrowKey(ss3[1]!, rest.slice(0, ss3[0].length)))
      i += ss3[0].length
      continue
    }
    if (rest.startsWith('^[[A') || rest.startsWith('^[[B')) {
      keys.push(arrowKey(rest[3]!, rest.slice(0, 4)))
      i += 4
      continue
    }
    const ch = rest[0]!
    if (ch === '\u2191' || ch === '\u25B2') {
      keys.push({ name: 'up', raw: ch })
      i += 1
      continue
    }
    if (ch === '\u2193' || ch === '\u25BC') {
      keys.push({ name: 'down', raw: ch })
      i += 1
      continue
    }
    if (ch === '\r' || ch === '\n') {
      keys.push({ name: 'enter', raw: ch })
      i += 1
      continue
    }
    if (ch === '\x03') {
      keys.push({ name: 'interrupt', raw: ch })
      i += 1
      continue
    }
    if (ch === 'k' || ch === 'w' || ch === 'K' || ch === 'W') {
      keys.push({ name: 'up', raw: ch })
      i += 1
      continue
    }
    if (ch === 'j' || ch === 's' || ch === 'J' || ch === 'S') {
      keys.push({ name: 'down', raw: ch })
      i += 1
      continue
    }
    if (ch >= '1' && ch <= '9') {
      keys.push({ name: 'digit', digit: Number(ch), raw: ch })
      i += 1
      continue
    }
    keys.push({ name: 'other', raw: ch })
    i += 1
  }
  return keys
}

function arrowKey(letter: string, raw: string): MenuKey {
  if (letter === 'A') return { name: 'up', raw }
  if (letter === 'B') return { name: 'down', raw }
  return { name: 'other', raw }
}

export function reduceMenu(state: MenuState, key: MenuKey, optionCount: number): MenuState {
  if (optionCount <= 0) return { ...state, selected: false }
  if (key.name === 'interrupt') return { ...state, interrupt: true }
  if (key.name === 'up') {
    return { ...state, index: (state.index - 1 + optionCount) % optionCount }
  }
  if (key.name === 'down') {
    return { ...state, index: (state.index + 1) % optionCount }
  }
  if (key.name === 'enter') return { ...state, selected: true }
  if (key.name === 'digit' && key.digit !== undefined) {
    const i = key.digit - 1
    if (i >= 0 && i < optionCount) return { index: i, selected: true, interrupt: false }
  }
  return state
}

export function renderMenu(prompt: string, options: MenuOption[], index: number): string {
  const lines = [prompt, '']
  options.forEach((opt, i) => {
    const cursor = i === index ? '▸ ' : '  '
    const mark = opt.disabled ? '(unavailable) ' : ''
    lines.push(`${cursor}${i + 1}. ${mark}${opt.label}`)
  })
  lines.push('')
  lines.push('  ↑/↓ move · Enter select · 1-9 shortcut  (paste ↑/↓ from clipboard works too)')
  return lines.join('\n')
}

export async function selectWithArrows<T>(
  prompt: string,
  options: MenuOption<T>[],
  io: {
    stdin?: NodeJS.ReadStream
    stdout?: NodeJS.WriteStream
    fallback?: () => T
  } = {},
): Promise<T> {
  const stdin = io.stdin ?? process.stdin
  const stdout = io.stdout ?? process.stdout
  const selectable = options.filter((o) => !o.disabled)
  if (selectable.length === 0) throw new Error('No selectable options')

  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    if (io.fallback) return io.fallback()
    return selectable[0]!.value
  }

  stdin.setRawMode(true)
  if (stdin.isPaused()) stdin.resume()

  let state: MenuState = { index: 0, selected: false, interrupt: false }
  const paint = (): void => {
    stdout.write(`\n${renderMenu(prompt, selectable, state.index)}\n`)
  }
  paint()

  return new Promise<T>((resolve, reject) => {
    const finish = (fn: () => void): void => {
      stdin.off('data', onData)
      try {
        stdin.setRawMode(false)
      } catch {
        // ignore
      }
      fn()
    }
    const apply = (keys: MenuKey[]): void => {
      for (const key of keys) {
        const next = reduceMenu(state, key, selectable.length)
        if (next.interrupt) {
          finish(() => reject(new Error('interrupted')))
          return
        }
        if (next.selected) {
          const picked = selectable[next.index]
          finish(() => resolve((picked ?? selectable[0]!).value))
          return
        }
        if (next.index !== state.index) {
          state = next
          paint()
        }
      }
    }
    const onData = (buf: Buffer | string): void => {
      const text = typeof buf === 'string' ? buf : buf.toString('utf8')
      apply(parseKeys(text))
    }
    stdin.on('data', onData)
  })
}
