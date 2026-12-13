/** Pack and consume the real artifact, including strict public declarations. */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const directory = resolve('artifacts/ci/package')
const consumer = join(directory, 'consumer')
rmSync(directory, { recursive: true, force: true })
mkdirSync(consumer, { recursive: true })
const run = (command, args, cwd = resolve('.')) => {
  console.log(`::group::${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 600000, maxBuffer: 32 * 1024 * 1024 })
  process.stdout.write(result.stdout ?? '')
  process.stderr.write(result.stderr ?? '')
  console.log('::endgroup::')
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed with ${result.status ?? result.error}`)
  return result
}

run('npm', ['pack', '--ignore-scripts', '--pack-destination', directory])
const tarball = join(directory, `${pkg.name}-${pkg.version}.tgz`)
const contents = run('tar', ['-tf', tarball]).stdout
if (!contents.includes('package/cordis.patch.yml\n')) throw new Error('cordis.patch.yml missing from the artifact')
if (pkg.icon !== './icon.svg') throw new Error('package icon declaration missing or unexpected')
if (!contents.includes('package/icon.svg\n')) throw new Error('icon.svg missing from the artifact')
const clientDeclarations = readFileSync('lib/client/index.d.ts', 'utf8')
if (/from ['"][^'"]+\.tsx?['"]/.test(clientDeclarations)) {
  throw new Error('public declarations contain non-portable TypeScript source extensions')
}
if (contents.split('\n').some(name => /(?:^|\/)src\//.test(name) || /\.(?:ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name))) {
  throw new Error('TypeScript sources leaked into the artifact')
}
run('npm', ['init', '-y'], consumer)
const pinnedCohort = [
  '@deepseek-ai/cordis', '@deepseek-ai/dsh-api-remotes', '@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-llm-pi-ai',
  '@deepseek-ai/dsh-settings', '@deepseek-ai/schemastery',
  'react', 'react-dom', '@types/react', '@types/react-dom',
].map(name => {
  const version = pkg.devDependencies[name]
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Package check requires an exact development cohort: ${name}`)
  }
  return `${name}@${version}`
})
run('npm', [
  'install', '--no-audit', '--no-fund', '--legacy-peer-deps=false', tarball, ...pinnedCohort,
  'typescript@5.9.3',
], consumer)
run('node', ['-e', `
  import('dsh-custom-headers').then((m) => {
    if (m.name !== 'dsh-custom-headers') throw new Error('host entry name mismatch')
    const actual = Object.keys(m).sort().join(',')
    const expected = 'Config,apply,inject,name'
    if (actual !== expected) throw new Error(\`host entry exports mismatch: \${actual}\`)
  })
`], consumer)
writeFileSync(join(consumer, 'check.mts'), `import { apply as applyHost } from 'dsh-custom-headers'
import type { RemoteApi } from 'dsh-custom-headers/client'
import type { Context } from '@deepseek-ai/cordis'
declare const ctx: Context
declare const api: RemoteApi
applyHost(ctx)
void api
`)
run(join(consumer, 'node_modules/.bin/tsc'), [
  '--noEmit', '--strict', '--skipLibCheck', 'false', '--module', 'NodeNext', '--moduleResolution', 'NodeNext',
  '--target', 'ES2022', '--lib', 'ES2022,DOM', '--jsx', 'react-jsx', 'check.mts',
], consumer)
run('node', ['-e', `
  const fs = require('fs')
  const path = require.resolve('dsh-custom-headers/client')
  const source = fs.readFileSync(path, 'utf8')
  let registration
  const window = { __ModuleLoader__: { load(value) { registration = value } } }
  new Function('window', source)(window)
  if (registration?.id !== 'dsh-custom-headers') throw new Error('client module id mismatch')
  const client = registration.factory(require)
  if (client.name !== 'dsh-custom-headers' || typeof client.apply !== 'function') {
    throw new Error('client factory exports mismatch')
  }
  console.log('artifact OK:', require('dsh-custom-headers/package.json').version)
`], consumer)
console.log(`Package artifact passed: ${pkg.name}@${pkg.version}`)
