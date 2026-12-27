/** Real Loader + Schemastery volatile Config lifecycle on DSH 0.4.0-rc.1. */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as plugin from '../src/index.js'
import { PI_AI_NS } from '../src/constants.js'
import type { HeaderProfile } from '../src/headers.js'
import { isRecord } from '../src/headers.js'

const INITIAL: HeaderProfile[] = [{ id: 'gw', headers: [{ name: 'X-Tenant', value: 'base' }] }]

afterEach(() => { vi.restoreAllMocks() })

/**
 * Mount the plugin as a real Loader entry so Loader's own internal/config
 * interpolation and volatile-only commit path (`entry.update`) run unchanged.
 * @param providers - pi-ai namespace section returned by the settings stub.
 */
async function loaderHarness(providers: Record<string, unknown> = {
  acme: { models: [{ id: 'm1', headersProfile: 'gw' }] },
}) {
  const ctx = new Context()
  await ctx.plugin(Loader)
  const configureDispose = vi.fn()
  const configure = vi.fn(() => configureDispose)
  ctx.provide('settings', {
    configure,
    describe: () => [{ ns: PI_AI_NS, value: { providers } }],
  } as never)
  ctx.loader.builtins[plugin.name] = plugin
  const id = await ctx.loader.create({
    name: `cordis:${plugin.name}`,
    config: { profiles: INITIAL },
  })
  const entry = ctx.loader.resolve(id)
  await entry.fiber?.await()
  const dispatch = (): Headers => {
    const headers = new Headers()
    return ctx.waterfall(
      'llm-pi-ai/request-headers',
      Object.freeze({ provider: 'acme', model: 'm1', baseURL: 'https://example.org' }),
      headers,
      () => headers,
    )
  }
  return { ctx, entry, configure, configureDispose, dispatch }
}

/** Serialize a value as Loader's YAML `!!js` expression node. */
const jsExpr = (value: unknown): Record<string, unknown> => ({ __jsExpr: JSON.stringify(value) })

/** Read the volatile `profiles` cell from a resolved effective config. */
function profilesCell(config: unknown): { get(): HeaderProfile[] } {
  if (!isRecord(config) || !isRecord(config['profiles'])) throw new Error('expected profiles cell')
  const cell = config['profiles']
  if (typeof cell['get'] !== 'function') throw new Error('expected volatile get()')
  return cell as { get(): HeaderProfile[] }
}

describe('Loader volatile config lifecycle (DSH 0.4.0-rc.1)', () => {
  it('applies valid volatile edits without remounting and keeps them on header dispatch', async () => {
    const h = await loaderHarness()
    try {
      const fiber = h.entry.fiber!
      expect(h.dispatch().get('x-tenant')).toBe('base')
      await h.entry.update({ config: { profiles: [{ id: 'gw', headers: [{ name: 'X-Tenant', value: 'edited' }] }] } })
      expect(h.entry.fiber).toBe(fiber)
      expect(fiber.state).toBe(2) // FiberState.ACTIVE
      expect(h.configure).toHaveBeenCalledTimes(1)
      expect(h.dispatch().get('x-tenant')).toBe('edited')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('rejects invalid profiles supplied through YAML !!js expressions in resolveConfig', async () => {
    const h = await loaderHarness()
    try {
      for (const profiles of [
        [{ id: 'dup', headers: [] }, { id: 'DUP', headers: [] }],
        [{ id: 'x', headers: [{ name: 'bad\nname', value: 'v' }] }],
        [{ id: 'x', headers: [{ name: 'X-Bad', value: 'line\nbreak' }] }],
        [{ id: '   ', headers: [] }],
      ]) {
        expect(() => h.entry.fiber!.resolveConfig({ profiles: jsExpr(profiles) })).toThrow(/custom-headers:/)
      }
      // Valid !!js expressions remain supported.
      expect(() => h.entry.fiber!.resolveConfig({
        profiles: jsExpr([{ id: 'gw', headers: [{ name: 'X-Tenant', value: 'ok' }] }]),
      })).not.toThrow()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('never commits invalid !!js profiles to live references on Loader volatile updates', async () => {
    const h = await loaderHarness()
    try {
      for (const profiles of [
        [{ id: 'dup', headers: [] }, { id: 'DUP', headers: [] }],
        [{ id: 'x', headers: [{ name: 'bad\nname', value: 'v' }] }],
      ]) {
        await Promise.resolve(h.entry.update({ config: { profiles: jsExpr(profiles) } })).catch(() => undefined)
        expect(h.entry.fiber!.state).toBe(2)
        expect(profilesCell(h.entry.fiber!.effectiveConfig).get()).toEqual(INITIAL)
        expect(h.dispatch().get('x-tenant')).toBe('base')
      }

      await h.entry.update({
        config: { profiles: jsExpr([{ id: 'gw', headers: [{ name: 'X-Tenant', value: 'from-js' }] }]) },
      })
      expect(h.dispatch().get('x-tenant')).toBe('from-js')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('disposes the config listener, page policy and waterfall listener with the entry', async () => {
    const h = await loaderHarness()
    try {
      const entryFiber = h.entry.fiber!
      await entryFiber.dispose()
      expect(h.configureDispose).toHaveBeenCalledTimes(1)
      expect(h.dispatch().has('x-tenant')).toBe(false)
      // Root fiber's own config resolution is not touched by the disposed entry's hook.
      expect(h.ctx.events.waterfall('internal/config', h.ctx.fiber, () => ({
        profiles: [{ id: 'a' }, { id: 'A' }],
      }))).toEqual({ profiles: [{ id: 'a' }, { id: 'A' }] })
    } finally { await h.ctx.fiber.dispose() }
  })
})
