import type { Controller, DecisionRequest } from '@boardsmith/core'
import { selectWithArrows } from './menu.js'

export class HumanController<TView = unknown, TValue = unknown> implements Controller<TView, TValue> {
  constructor(
    private readonly opts: {
      render: (view: TView) => string
      fallback: (view: TView, request: DecisionRequest) => TValue
      stdin?: NodeJS.ReadStream
      stdout?: NodeJS.WriteStream
    },
  ) {}

  async decide(view: TView, request: DecisionRequest): Promise<TValue> {
    const stdout = this.opts.stdout ?? process.stdout
    stdout.write(`${this.opts.render(view)}\n\n`)
    const options = (request.options ?? [])
      .filter((o) => !o.disabled)
      .map((o) => ({ value: o.value as TValue, label: o.label }))
    return selectWithArrows(request.prompt, options, {
      ...(this.opts.stdin ? { stdin: this.opts.stdin } : {}),
      ...(this.opts.stdout ? { stdout: this.opts.stdout } : {}),
      fallback: () => this.opts.fallback(view, request),
    })
  }
}
