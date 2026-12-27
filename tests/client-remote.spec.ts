// @vitest-environment jsdom
/**
 * Real Cordis fiber lifecycle for the browser half against Cordis 4.3 associated
 * service keys (`remote:settings`) and `ctx.remote.settings` / `ctx.remote.$on`
 * traceable property access — no hand-mocked `ctx` proxy.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import * as client from '../src/client/index.js'
import { CUSTOM_HEADERS_NS, PLUGIN_ID } from '../src/constants.js'

declare module '@deepseek-ai/cordis' {
  interface Events {
    'connection/reset'(): void
    'test-remote/settings/document-updated'(ns: string, revision?: number): void
  }
}

interface Disposer { (): void }

/** Minimal `slots` service implementing declaration-gated `inject` and `register`. */
function makeSlotsService() {
  const registrations: Array<{ options: Record<string, unknown>; dispose: Disposer }> = []
  const pending: Array<{ name: string; stopped: boolean }> = []
  return {
    registrations,
    inject(name: string, registrar: () => unknown) {
      const entry: { name: string; stopped: boolean; active?: () => void } = { name, stopped: false }
      pending.push(entry)
      queueMicrotask(() => {
        if (entry.stopped) return
        const dispose = registrar()
        if (typeof dispose === 'function') entry.active = dispose as () => void
      })
      return () => {
        entry.stopped = true
        entry.active?.()
        const at = pending.indexOf(entry)
        if (at >= 0) pending.splice(at, 1)
      }
    },
    register(options: Record<string, unknown>, component: unknown) {
      let disposed = false
      const entry = { options, component, dispose: () => { disposed = true } }
      registrations.push(entry)
      return () => {
        if (disposed) return
        entry.dispose()
        const at = registrations.indexOf(entry)
        if (at >= 0) registrations.splice(at, 1)
      }
    },
  }
}

class TestRemoteService extends Service {
  constructor(ctx: Context) {
    super(ctx, 'remote')
  }

  /** Prototype method: Cordis `bind` traces `this.ctx` to the caller's fiber. */
  $on(event: string, listener: (...args: unknown[]) => void): Disposer {
    return this.ctx.events.on(`test-remote/${event}`, listener)
  }
}

class TestSettingsRemoteService extends Service {
  readonly describe = vi.fn(async () => ({
    ok: true as const,
    value: { namespaces: [], writable: true },
  }))
  readonly mutate = vi.fn(async () => ({
    ok: false as const,
    error: { code: 'unused', message: 'unused' },
  }))
  constructor(ctx: Context) {
    super(ctx, 'remote:settings')
  }
}

const localeStub = {
  register: vi.fn(() => () => {}),
  bind: vi.fn(() => (key: string) => key),
  subscribe: vi.fn(() => () => {}),
  getSnapshot: () => ({ revision: 0 }),
}

afterEach(() => {
  document.head.querySelectorAll('style').forEach(node => node.remove())
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('client apply() under a real Cordis 4.3 fiber', () => {
  it('waits for remote:settings (parked on remote alone), resolves ctx.remote.settings, and tears down with its fiber', async () => {
    const root = new Context()
    const slots = makeSlotsService()
    const localeService = {
      register: localeStub.register,
      bind: localeStub.bind,
      subscribe: localeStub.subscribe,
      getSnapshot: localeStub.getSnapshot,
    }
    root.provide('slots', slots as never)
    root.provide('locale', localeService as never)
    await root.plugin(TestRemoteService)
    root.on('connection/reset', () => { /* carrier event declared on client contexts */ })

    const fiber = root.plugin({
      name: client.name,
      inject: client.inject,
      apply: client.apply as never,
    })
    try {
      // Only `remote` is present; `remote:settings` has not mounted yet.
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(fiber.state).toBe(0) // FiberState.PENDING — parked on `remote:settings`
      expect(slots.registrations).toHaveLength(0)
      expect(document.head.querySelector(`style[data-plugin-styles="${PLUGIN_ID}"]`)).toBeNull()

      await root.plugin(TestSettingsRemoteService)
      await fiber
      expect(fiber.state).toBe(2) // FiberState.ACTIVE
      expect(document.head.querySelector(`style[data-plugin-styles="${PLUGIN_ID}"]`)).not.toBeNull()

      await vi.waitFor(() => {
        expect(slots.registrations.some(entry => entry.options['name'] === 'plugins.bundle.config')).toBe(true)
      })
      expect(localeService.register).toHaveBeenCalledWith(PLUGIN_ID, expect.objectContaining({ en: expect.any(Object), zh: expect.any(Object) }))

      // `ctx.remote.settings` must resolve through the associated-service key
      // to the exact `remote:settings` instance, and its methods must work.
      const card = slots.registrations.find(entry => entry.options['name'] === 'plugins.bundle.config')!
      const injected = (card.options['inject'] as () => { api: { settings: { describe(): Promise<unknown> } }; subscribe(fn: () => void): () => void })()
      const settingsService = root.get('remote:settings') as unknown as TestSettingsRemoteService
      await injected.api.settings.describe()
      expect(settingsService.describe).toHaveBeenCalledWith()

      // `ctx.remote.$on('settings/document-updated')` delivers matching namespace
      // invalidations to the card subscription and ignores unrelated namespaces.
      const cardListener = vi.fn()
      const unsubscribe = injected.subscribe(cardListener)
      root.emit('test-remote/settings/document-updated', 'llm-unrelated', 1)
      expect(cardListener).not.toHaveBeenCalled()
      root.emit('test-remote/settings/document-updated', CUSTOM_HEADERS_NS, 2)
      expect(cardListener).toHaveBeenCalledTimes(1)
      unsubscribe()
      root.emit('test-remote/settings/document-updated', CUSTOM_HEADERS_NS, 3)
      expect(cardListener).toHaveBeenCalledTimes(1)
    } finally {
      await fiber.dispose()
    }

    // Everything registered on the plugin fiber is withdrawn on unload.
    expect(slots.registrations).toHaveLength(0)
    expect(document.head.querySelector(`style[data-plugin-styles="${PLUGIN_ID}"]`)).toBeNull()
    expect(document.querySelector(`[data-plugin="${PLUGIN_ID}"]`)).toBeNull()
    expect(localeService.register.mock.results[0]?.value).toBeDefined()
    await root.fiber.dispose()
  })
})
