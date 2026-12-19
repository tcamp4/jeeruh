import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const target = resolve(process.env.CARGO_TARGET_DIR || 'backend/target')
const binary = resolve(target, 'debug', process.platform === 'win32' ? 'backlogbear.exe' : 'backlogbear')
const result = spawnSync(process.execPath, ['--experimental-strip-types', '--test', 'tests/*.test.ts'], {
  stdio: 'inherit',
  env: { ...process.env, BACKLOGBEAR_TEST_BINARY: binary },
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
