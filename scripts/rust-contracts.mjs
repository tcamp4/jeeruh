// Export build inputs only. The Rust service runs without a JS runtime.
import { writeFileSync } from 'node:fs'
import { z } from 'zod'
import { command } from '../server/actions.ts'
import { question } from '../server/agent.ts'
import { toolSpec } from '../server/openapi.ts'
import { demoMembers, demoWorkspace } from '../server/seed.ts'

const emit = (file, value) =>
  writeFileSync(new URL('../backend/assets/' + file + '.json', import.meta.url), JSON.stringify(value) + '\n')
const schema = (input) => z.toJSONSchema(input, { io: 'input', reused: 'ref', unrepresentable: 'any' })
emit('command', schema(command))
emit('question', schema(question))
emit('openapi', toolSpec())
// Use a fixed epoch for reproducible fixtures. The server shifts dates on first launch.
const Clock = Date
const epoch = Clock.UTC(2026, 0, 12, 12)
globalThis.Date = class extends Clock {
  constructor(...args) {
    super(...(args.length ? args : [epoch]))
  }
  static now() {
    return epoch
  }
}
emit('demo', { epoch, members: demoMembers, data: demoWorkspace() })
