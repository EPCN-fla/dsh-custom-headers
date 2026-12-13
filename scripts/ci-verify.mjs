/** Run the Node 24 leg or render it into GitHub Actions Summary. */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { readCompatibility } from './ci-compatibility.mjs'

const [mode, major] = process.argv.slice(2)
const directory = resolve('artifacts/ci')
const versions = Object.keys(readCompatibility().entries)
const version = process.env.DSH_TEST_VERSION
if (!versions.includes(version)) throw new Error('DSH_TEST_VERSION must name a supported exact version')

if (mode === 'summary') {
  const lines = [`## DSH ${version} — Node 24`, '',
    '| Node | Setup | Verification | Install | Typecheck | Tests | Scripts | Build | Package |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |']
  for (const node of ['24']) {
    let report
    try { report = JSON.parse(readFileSync(`${directory}/node-${node}.json`, 'utf8')) } catch { /* A failed setup has no report. */ }
    const status = key => report?.steps.find(step => step.name === key)?.status ?? 'not run'
    lines.push(`| ${report?.node ?? node} | ${process.env[`SETUP_${node}`] ?? 'unknown'} | ${process.env[`VERIFY_${node}`] ?? 'unknown'} | ${status('install')} | ${status('typecheck')} | ${status('test')} | ${status('scripts')} | ${status('build')} | ${status('package')} |`)
  }
  lines.push('', 'Logs and temporary tarballs stay on the runner; no artifacts or GitHub Release are uploaded.', '')
  const text = lines.join('\n')
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
  else process.stdout.write(text)
} else if (mode === 'verify' && major === '24') {
  const [actualMajor, actualMinor, actualPatch] = process.versions.node.split('.').map(Number)
  if (actualMajor !== 24 || actualMinor < 22 || (actualMinor === 22 && actualPatch < 3)) throw new Error(`Expected Node ^24.22.3, got ${process.version}`)
  mkdirSync(directory, { recursive: true })
  const report = { node: process.version, dsh: version, steps: [] }
  const save = () => writeFileSync(`${directory}/node-${major}.json`, `${JSON.stringify(report, null, 2)}\n`)
  const run = (name, args) => {
    console.log(`::group::Node ${major}: ${name}`)
    const result = spawnSync('npm', args, { encoding: 'utf8', timeout: 600000, maxBuffer: 32 * 1024 * 1024 })
    process.stdout.write(result.stdout ?? '')
    process.stderr.write(result.stderr ?? '')
    if (result.error) console.error(result.error.message)
    console.log('::endgroup::')
    const status = result.status === 0 ? 'passed' : 'failed'
    report.steps.push({ name, status, exitCode: result.status })
    save()
    return status === 'passed'
  }
  // Reuse the selected cohort's committed lockfile. Install scripts never run here.
  if (run('install', ['ci', '--ignore-scripts', '--legacy-peer-deps=false'])) {
    run('typecheck', ['run', 'typecheck'])
    run('test', ['run', 'test'])
    run('scripts', ['run', 'test:scripts'])
    if (run('build', ['run', 'build'])) {
      run('package', ['run', 'pack:check'])
    } else {
      report.steps.push({ name: 'package', status: 'skipped' })
      save()
    }
  } else {
    for (const name of ['typecheck', 'test', 'scripts', 'build', 'package']) report.steps.push({ name, status: 'skipped' })
    save()
  }
  process.exitCode = report.steps.some(step => step.status === 'failed') ? 1 : 0
} else {
  throw new Error('Usage: node scripts/ci-verify.mjs verify <24> | summary')
}
