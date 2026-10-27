/**
 * Rectangular grids and n-in-a-row detection. Used by tic-tac-toe, connect-four, etc.
 */

export function cellIndex(x: number, y: number, width: number): number {
  return y * width + x
}

export function winningLines(width: number, height: number, n: number): number[][] {
  const lines: number[][] = []
  const dirs: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (const [dx, dy] of dirs) {
        const line: number[] = []
        for (let k = 0; k < n; k++) {
          const nx = x + dx * k
          const ny = y + dy * k
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
            line.length = 0
            break
          }
          line.push(cellIndex(nx, ny, width))
        }
        if (line.length === n) lines.push(line)
      }
    }
  }
  return lines
}

export function lineWinner<T>(cells: Array<T | null>, lines: number[][]): T | null {
  for (const line of lines) {
    const first = cells[line[0]!]
    if (first == null) continue
    if (line.every((i) => cells[i] === first)) return first
  }
  return null
}

/** Gravity drop: lowest empty cell in a column, or -1. */
export function dropInColumn(cells: Array<unknown | null>, width: number, height: number, column: number): number {
  for (let y = height - 1; y >= 0; y--) {
    const i = cellIndex(column, y, width)
    if (cells[i] == null) return i
  }
  return -1
}
