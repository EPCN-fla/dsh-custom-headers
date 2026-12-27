/** Exact DSH 0.4.0-rc.1 compatibility contract and lockfile cohort purity. */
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
  packages: Record<string, { version?: string; name?: string; peerDependencies?: Record<string, string>; engines?: Record<string, string> }>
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

describe('exact DSH 0.4.0-rc.1 cohort', () => {
  it('pins engines.dsh, every DSH peer and dshCompatibility to 0.4.0-rc.1', () => {
    expect(manifest.version).toBe('0.7.0')
    expect(manifest.engines['dsh']).toBe('0.4.0-rc.1')
    expect(manifest.engines['node']).toBe('^24.22.3 || >=26.13.1')
    expect(Object.keys(manifest.dshCompatibility)).toEqual(['0.4.0-rc.1'])
    expect(manifest.dshCompatibility['0.4.0-rc.1']).toEqual({ cordis: '4.3.0', schemastery: '3.21.0' })
    expect(manifest.peerDependencies['@deepseek-ai/cordis']).toBe('~4.3.0')
    expect(manifest.peerDependencies['@deepseek-ai/schemastery']).toBe('~3.21.0')
    for (const name of DSH_PEERS) {
      expect(manifest.peerDependencies[name], name).toBe('0.4.0-rc.1')
      expect(manifest.devDependencies[name], name).toBe('0.4.0-rc.1')
    }
    expect(manifest.devDependencies['@deepseek-ai/cordis']).toBe('4.3.0')
    expect(manifest.devDependencies['@deepseek-ai/schemastery']).toBe('3.21.0')
    expect(manifest.devDependencies['@earendil-works/pi-ai']).toBe('1.11.0')
  })

  it('admits only 0.4.0-rc.1 under semver includePrerelease (DSH compatibility gate)', () => {
    // DSH evaluates engines.dsh and @deepseek-ai/dsh-* peers with includePrerelease: true
    // (packages/boot/app-boot/src/plugin-compatibility.ts).
    const ranges = [
      manifest.engines['dsh']!,
      ...DSH_PEERS.map(name => manifest.peerDependencies[name]!),
    ]
    for (const range of ranges) {
      expect(semver.satisfies('0.4.0-rc.1', range, { includePrerelease: true }), range).toBe(true)
      for (const other of ['0.3.0-rc.5', '0.3.0', '0.4.0-alpha.3', '0.4.0-rc.2', '0.4.0', '0.4.1-rc.1', '0.5.0-rc.1']) {
        expect(semver.satisfies(other, range, { includePrerelease: true }), `${range} vs ${other}`).toBe(false)
      }
    }
    // Sanity: broad prerelease ranges that would admit rc.2 are deliberately absent.
    expect(semver.satisfies('0.4.0-rc.2', '>=0.4.0-rc.1 <0.4.0', { includePrerelease: true })).toBe(true)
  })

  it('resolves only 0.4.0-rc.1 DSH packages and cohort Cordis/Schemastery across the whole lockfile', () => {
    expect(lock.packages['']?.version).toBe('0.7.0')
    expect(lock.packages['']?.engines?.['dsh']).toBe('0.4.0-rc.1')
    expect(lock.packages['']?.peerDependencies).toEqual(manifest.peerDependencies)
    for (const [path, info] of Object.entries(lock.packages)) {
      if (path === '') continue
      const name = info.name ?? lockPackageName(path)
      if (name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')) {
        expect(info.version, path).toBe('0.4.0-rc.1')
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
