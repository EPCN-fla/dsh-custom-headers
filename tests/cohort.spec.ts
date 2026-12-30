/** Runtime admission is shared; development and CI each use a single DSH cohort. */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const semver = require('semver') as {
  satisfies(version: string, range: string, options?: { includePrerelease?: boolean }): boolean
}

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string
  engines: Record<string, string>
  peerDependencies: Record<string, string>
  devDependencies: Record<string, string>
  dshCompatibility: Record<string, { cordis: string; schemastery: string }>
}

const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')) as {
  packages: Record<string, { version?: string; name?: string; peerDependencies?: Record<string, string>; devDependencies?: Record<string, string>; engines?: Record<string, string> }>
}

/** Package name of a `node_modules` lock path (last `node_modules/` segment wins). */
function lockPackageName(path: string): string {
  const index = path.lastIndexOf('node_modules/')
  return index < 0 ? '' : path.slice(index + 'node_modules/'.length)
}

const DSH_PEERS = [
  '@deepseek-ai/dsh-api-remotes',
  '@deepseek-ai/dsh-llm',
  '@deepseek-ai/dsh-llm-pi-ai',
  '@deepseek-ai/dsh-settings',
]

const SUPPORTED = ['0.4.0-rc.1', '0.4.0-rc.2']
const cohort = process.env['DSH_TEST_VERSION'] ?? '0.4.0-rc.2'

describe('DSH compatibility', () => {
  it('aligns engines.dsh and DSH peers with the exact CI matrix', () => {
    expect(manifest.engines['dsh']).toBe(SUPPORTED.join(' || '))
    expect(manifest.engines['node']).toBe('^24.22.3 || >=26.13.1')
    expect(Object.keys(manifest.dshCompatibility)).toEqual(SUPPORTED)
    for (const version of SUPPORTED) {
      expect(manifest.dshCompatibility[version]).toEqual({ cordis: '4.3.0', schemastery: '3.21.0' })
    }
    expect(manifest.peerDependencies['@deepseek-ai/cordis']).toBe('~4.3.0')
    expect(manifest.peerDependencies['@deepseek-ai/schemastery']).toBe('~3.21.0')
    expect(Object.keys(manifest.peerDependencies).filter(name => name.startsWith('@deepseek-ai/dsh-')).sort()).toEqual(DSH_PEERS)
    for (const name of DSH_PEERS) {
      expect(manifest.peerDependencies[name], name).toBe(manifest.engines['dsh'])
    }
    expect(manifest.devDependencies['@deepseek-ai/cordis']).toBe('4.3.0')
    expect(manifest.devDependencies['@deepseek-ai/schemastery']).toBe('3.21.0')
    expect(manifest.devDependencies['@earendil-works/pi-ai']).toBe('1.11.0')
  })

  it('admits only the reviewed hosts under semver includePrerelease', () => {
    // DSH checks engines.dsh first; peers must work independently for package managers.
    const ranges = [
      manifest.engines['dsh']!,
      ...DSH_PEERS.map(name => manifest.peerDependencies[name]!),
    ]
    for (const range of ranges) {
      for (const version of SUPPORTED) {
        expect(semver.satisfies(version, range, { includePrerelease: true }), `${range} vs ${version}`).toBe(true)
      }
      for (const other of ['0.3.0-rc.5', '0.3.0', '0.4.0-alpha.3', '0.4.0-rc.1.1', '0.4.0-rc.3', '0.4.0', '0.4.1-rc.1', '0.5.0-rc.1']) {
        expect(semver.satisfies(other, range, { includePrerelease: true }), `${range} vs ${other}`).toBe(false)
      }
    }
  })

  it('pins the selected cohort in development, the installed tree and the whole lockfile', () => {
    expect(SUPPORTED).toContain(cohort)
    expect(lock.packages['']?.version).toBe(manifest.version)
    expect(lock.packages['']?.engines).toEqual(manifest.engines)
    expect(lock.packages['']?.peerDependencies).toEqual(manifest.peerDependencies)
    expect(lock.packages['']?.devDependencies).toEqual(manifest.devDependencies)
    for (const name of [...DSH_PEERS, '@deepseek-ai/dsh-client-ui-slots']) {
      expect(manifest.devDependencies[name], name).toBe(cohort)
      expect(lock.packages[`node_modules/${name}`]?.version, name).toBe(cohort)
      expect(require(`${name}/package.json`).version, name).toBe(cohort)
    }
    for (const [path, info] of Object.entries(lock.packages)) {
      if (path === '') continue
      const name = info.name ?? lockPackageName(path)
      if (name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')) {
        expect(info.version, path).toBe(cohort)
      }
      if (name === '@deepseek-ai/cordis') {
        expect(semver.satisfies(info.version!, '~4.3.0', { includePrerelease: true }), path).toBe(true)
        expect(info.version, path).toBe('4.3.0')
      }
      if (name === '@deepseek-ai/schemastery') {
        expect(semver.satisfies(info.version!, '~3.21.0', { includePrerelease: true }), path).toBe(true)
        expect(info.version, path).toBe('3.21.0')
      }
    }
  })
})
