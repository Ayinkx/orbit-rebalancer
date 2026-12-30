import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)

const run = (cmd, cmdArgs) => {
  const result = spawnSync(cmd, cmdArgs, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })

  if (result.error) {
    console.error(`[test] Failed to run command: ${cmd} ${cmdArgs.join(' ')}`)
    console.error(result.error)
    process.exit(1)
  }

  if (typeof result.status === 'number' && result.status !== 0) {
    process.exit(result.status)
  }
}

const ensureTestDeps = (name) => {
  const vitestEntrypoint = join(process.cwd(), name, 'node_modules', 'vitest', 'vitest.mjs')
  if (existsSync(vitestEntrypoint)) {
    return
  }

  console.log(`[test] ${name} test dependencies are missing; installing ${name} packages...`)
  run('npm', ['run', `install:${name}`])
}

if (args.length > 0) {
  console.log('[test] Detected test filters; running backend tests only and skipping the other suites.')
  ensureTestDeps('backend')
  run('npm', ['run', 'test:backend', '--', ...args])
  process.exit(0)
}

run('npm', ['run', 'test:contracts'])
ensureTestDeps('backend')
run('npm', ['run', 'test:backend'])
ensureTestDeps('frontend')
run('npm', ['run', 'test:frontend'])
