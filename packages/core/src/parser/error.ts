export class ParseError extends Error {
  readonly line: number
  readonly col: number

  constructor(message: string, line: number, col: number) {
    super(`${message} at ${line}:${col}`)
    this.name = 'ParseError'
    this.line = line
    this.col = col
  }
}
