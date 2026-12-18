/** Real Cordis dispatch against the DSH 0.3.0-rc.1 through rc.4 pi-ai and settings contracts. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { attributionHeaders } from '@deepseek-ai/dsh-llm'
import * as plugin from '../src/index.js'
import { CUSTOM_HEADERS_NS, PI_AI_NS } from '../src/constants.js'
import type { HeaderProfile } from '../src/headers.js'

const initialProfiles: HeaderProfile[] = [
  { id: 'gw', headers: [{ name: 'X-Tenant', value: 'acme' }] },
]

async function harness() {
  const ctx = new Context()
  const dispose = vi.fn()
  const configure = vi.fn(() => dispose)
  let profiles = initialProfiles
  let pick: string | undefined = 'gw'
  ctx.provide('settings', {
    configure,
    describe: () => [{ ns: PI_AI_NS, value: { providers: {
      acme: { models: [{ id: 'm1', headersProfile: pick }, { id: 'm2' }] },
    } } }],
  } as never)
  const fiber = await ctx.plugin({
    name: plugin.name,
    inject: plugin.inject,
    apply(scope: Context) { plugin.apply(scope, { profiles: { get: () => profiles } }) },
  })
  const dispatch = (headers = new Headers(), provider = 'acme', model = 'm1', next = () => headers) =>
    ctx.waterfall('llm-pi-ai/request-headers', Object.freeze({ provider, model, baseURL: 'https://example.org' }), headers, next)
  return {
    ctx, fiber, configure, dispose, dispatch,
    setProfiles(value: HeaderProfile[]) { profiles = value },
    setPick(value?: string) { pick = value },
  }
}

afterEach(() => { vi.unstubAllEnvs() })

describe('pi-ai request-headers waterfall', () => {
  it('fills only missing names before next, runs it once and returns its exact result', async () => {
    const h = await harness()
    try {
      expect(h.configure).toHaveBeenCalledWith({ auto: false }, h.fiber)
      const input = new Headers({ 'X-TENANT': 'provider' })
      h.setProfiles([{ id: 'gw', headers: [...initialProfiles[0]!.headers, { name: 'X-New', value: 'yes' }] }])
      const result = new Headers()
      const next = vi.fn(() => {
        expect(input.get('x-tenant')).toBe('provider')
        expect(input.get('x-new')).toBe('yes')
        return result
      })
      expect(h.dispatch(input, 'acme', 'm1', next)).toBe(result)
      expect(next).toHaveBeenCalledTimes(1)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('isolates each call and reads live profile edits, deletions and picks', async () => {
    const h = await harness()
    try {
      const first = h.dispatch()
      h.setProfiles([{ id: 'gw', headers: [{ name: 'X-Tenant', value: 'edited' }] }])
      expect(h.dispatch().get('X-Tenant')).toBe('edited')
      h.setProfiles([])
      expect(h.dispatch().has('X-Tenant')).toBe(false)
      h.setProfiles(initialProfiles)
      h.setPick()
      expect(h.dispatch().has('X-Tenant')).toBe(false)
      expect(first.get('X-Tenant')).toBe('acme')
    } finally { await h.ctx.fiber.dispose() }
  })

  it.each([['other', 'm1'], ['acme', 'm2'], ['acme', 'missing']])('continues untouched on %s/%s', async (provider, model) => {
    const h = await harness()
    try {
      const input = new Headers({ 'X-Keep': 'yes' })
      const next = vi.fn(() => input)
      expect(h.dispatch(input, provider, model, next)).toBe(input)
      expect(Object.fromEntries(input)).toEqual({ 'x-keep': 'yes' })
      expect(next).toHaveBeenCalledTimes(1)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('reserves Harness attribution and propagates downstream errors without retry', async () => {
    vi.stubEnv('DSH_USER_AGENT_SUFFIX', 'dsh-profile/test')
    const h = await harness()
    try {
      h.setProfiles([{ id: 'gw', headers: [{ name: 'User-Agent', value: 'spoof' }] }])
      expect(h.dispatch().has('user-agent')).toBe(false)
      expect(attributionHeaders()['user-agent']).toContain('dsh-profile/test')
      const next = vi.fn(() => { throw new Error('downstream') })
      expect(() => h.dispatch(new Headers(), 'acme', 'm1', next)).toThrow('downstream')
      expect(next).toHaveBeenCalledTimes(1)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('removes the listener and page policy with its owning fiber', async () => {
    const h = await harness()
    try {
      expect(h.dispatch().get('x-tenant')).toBe('acme')
      await h.fiber.dispose()
      expect(h.dispatch().has('x-tenant')).toBe(false)
      expect(h.dispose).toHaveBeenCalledTimes(1)
    } finally { await h.ctx.fiber.dispose() }
  })
})

describe('settings forms', () => {
  it('keeps the existing namespaces and no longer requires the llm runtime service', () => {
    expect(CUSTOM_HEADERS_NS).toBe('custom-headers')
    expect(PI_AI_NS).toBe('llm-pi-ai')
    expect(plugin.inject).toEqual(['settings'])
  })

  it('validates only its own configuration through the real Cordis dispatcher', async () => {
    const ctx = new Context()
    try {
      ctx.provide('settings', { configure: () => () => {}, describe: () => [] } as never)
      const fiber = await ctx.plugin(plugin)
      const duplicate = { profiles: [...initialProfiles, { id: 'GW', headers: [] }] }
      expect(() => fiber.resolveConfig(duplicate)).toThrow(/case-insensitively/)
      expect(() => fiber.resolveConfig({ profiles: [
        { id: 'gw', headers: [{ name: 'bad\nname', value: 'value' }] },
      ] })).toThrow(/Fetch cannot represent/)
      expect(fiber.resolveConfig({ profiles: initialProfiles })).toBeDefined()
      expect(ctx.waterfall('internal/config', ctx.fiber, () => duplicate)).toEqual(duplicate)
    } finally { await ctx.fiber.dispose() }
  })
})
