import type { EffectNode, PrimitiveCall } from '../types/concepts.js'
import { ParseError } from './error.js'

/**
 * Recursive-descent parser for the function-call expression language (D16).
 *
 * Examples:
 *   modify(choose(combat.sides), strength, +5, until: combat_end)
 *   roll(1d6)
 *   fizzle()
 */
export function parseExpression(source: string): EffectNode {
  const p = new Parser(source)
  const node = p.parseExpr()
  p.skip()
  if (!p.eof()) p.fail('unexpected input after expression')
  return node
}

class Parser {
  private i = 0

  constructor(private readonly s: string) {}

  parseExpr(): EffectNode {
    return this.parsePrimary()
  }

  eof(): boolean {
    return this.i >= this.s.length
  }

  skip(): void {
    while (!this.eof()) {
      const c = this.s[this.i]
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
        this.i++
        continue
      }
      if (c === '#') {
        while (!this.eof() && this.s[this.i] !== '\n') this.i++
        continue
      }
      break
    }
  }

  fail(message: string): never {
    throw new ParseError(message, this.line(), this.col())
  }

  private parsePrimary(): EffectNode {
    this.skip()
    if (this.peek() === '(') {
      this.i++
      const inner = this.parseExpr()
      this.skip()
      this.expect(')')
      return inner
    }
    if (this.peek() === '"' || this.peek() === "'") {
      return { kind: 'literal', value: this.readString() }
    }
    if (this.isDice()) {
      return { kind: 'literal', value: this.readDice() }
    }
    if (this.isNumber()) {
      return { kind: 'literal', value: this.readNumber() }
    }
    if (this.isIdentStart()) {
      const name = this.readIdent()
      this.skip()
      if (this.peek() === '(') {
        return this.parseCall(name)
      }
      if (this.s.slice(this.i, this.i + 2) === '=>') {
        this.i += 2
        this.skip()
        return { kind: 'lambda', params: [name], body: this.parseExpr() }
      }
      const path = [name]
      while (this.peek() === '.') {
        this.i++
        this.skip()
        if (!this.isIdentStart()) this.fail('expected identifier after "."')
        path.push(this.readIdent())
      }
      if (path.length === 1 && name === 'true') return { kind: 'literal', value: true }
      if (path.length === 1 && name === 'false') return { kind: 'literal', value: false }
      if (path.length === 1 && name === 'null') return { kind: 'literal', value: false }
      return { kind: 'ident', path }
    }
    this.fail('expected expression')
  }

  private parseCall(name: string): PrimitiveCall {
    this.expect('(')
    const positional: EffectNode[] = []
    const args: Record<string, EffectNode> = {}
    this.skip()
    if (this.peek() !== ')') {
      for (;;) {
        this.skip()
        const named = this.tryNamedArg()
        if (named) {
          if (named.name in args) this.fail(`duplicate named argument "${named.name}"`)
          args[named.name] = named.value
        } else {
          positional.push(this.parseExpr())
        }
        this.skip()
        if (this.peek() === ',') {
          this.i++
          continue
        }
        break
      }
    }
    this.skip()
    this.expect(')')
    return { kind: 'call', name, args, positional }
  }

  private tryNamedArg(): { name: string; value: EffectNode } | null {
    const saved = this.i
    this.skip()
    if (!this.isIdentStart()) {
      this.i = saved
      return null
    }
    const name = this.readIdent()
    this.skip()
    if (this.peek() !== ':') {
      this.i = saved
      return null
    }
    this.i++
    const value = this.parseExpr()
    return { name, value }
  }

  private expect(ch: string): void {
    this.skip()
    if (this.peek() !== ch) this.fail(`expected "${ch}"`)
    this.i++
  }

  private peek(): string {
    return this.s[this.i] ?? ''
  }

  private isIdentStart(): boolean {
    const c = this.peek()
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c === '_'
  }

  private isIdentPart(c: string): boolean {
    return (
      (c >= 'A' && c <= 'Z') ||
      (c >= 'a' && c <= 'z') ||
      (c >= '0' && c <= '9') ||
      c === '_'
    )
  }

  private readIdent(): string {
    const start = this.i
    this.i++
    while (!this.eof() && this.isIdentPart(this.peek())) this.i++
    return this.s.slice(start, this.i)
  }

  private isDice(): boolean {
    return /^(?:\d+)d(?:\d+)/i.test(this.s.slice(this.i))
  }

  private readDice(): string {
    const m = /^(?:\d+)d(?:\d+)/i.exec(this.s.slice(this.i))
    if (!m) this.fail('expected dice spec')
    this.i += m[0].length
    return m[0]
  }

  private isNumber(): boolean {
    const c = this.peek()
    if (c === '+' || c === '-') {
      const n = this.s[this.i + 1]
      return n !== undefined && n >= '0' && n <= '9'
    }
    return c >= '0' && c <= '9'
  }

  private readNumber(): number {
    const start = this.i
    if (this.peek() === '+' || this.peek() === '-') this.i++
    while (!this.eof() && this.peek() >= '0' && this.peek() <= '9') this.i++
    if (this.peek() === '.') {
      const next = this.s[this.i + 1]
      if (next !== undefined && next >= '0' && next <= '9') {
        this.i++
        while (!this.eof() && this.peek() >= '0' && this.peek() <= '9') this.i++
      }
    }
    return Number(this.s.slice(start, this.i))
  }

  private readString(): string {
    const quote = this.peek()
    this.i++
    let out = ''
    while (!this.eof() && this.peek() !== quote) {
      if (this.peek() === '\\') {
        this.i++
        const esc = this.peek()
        if (esc === 'n') out += '\n'
        else if (esc === 't') out += '\t'
        else out += esc
        this.i++
      } else {
        out += this.peek()
        this.i++
      }
    }
    if (this.peek() !== quote) this.fail('unterminated string')
    this.i++
    return out
  }

  private line(): number {
    let line = 1
    for (let i = 0; i < this.i; i++) {
      if (this.s[i] === '\n') line++
    }
    return line
  }

  private col(): number {
    const lastNl = this.s.lastIndexOf('\n', this.i - 1)
    return this.i - lastNl
  }
}
