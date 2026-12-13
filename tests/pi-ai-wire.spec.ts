/** Exercise the plugin waterfall and real pi-ai stream with only fetch stubbed. */
import { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/index.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions'

/** Minimal chat-completion SSE reply (one content chunk, a stop, [DONE]). */
const SSE_BODY = [
  'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"m1","choices":[{"index":0,"delta":{"role":"assistant","content":"Hi"},"finish_reason":null}]}',
  '',
  'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"m1","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
  '',
  'data: [DONE]',
  '',
  '',
].join('\n')

interface Captured {
  url: string
  headers: Headers
  body: unknown
}

describe('pi-ai request header wire contract', () => {
  const originalFetch = globalThis.fetch
  let captured: Captured | undefined

  beforeEach(() => {
    captured = undefined
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      captured = {
        url: String(input),
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
      }
      return new Response(SSE_BODY, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    }) as typeof fetch
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('sends waterfall headers; profile headers win collisions; auth survives', async () => {
    const model = {
      id: 'm1',
      name: 'm1',
      api: 'openai-completions',
      provider: 'acme',
      baseUrl: 'https://gw.example/v1',
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 8192,
      maxTokens: 4096,
    } as unknown as Parameters<typeof streamSimple>[0]
    const context = {
      messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }],
    } as unknown as Parameters<typeof streamSimple>[1]

    const ctx = new Context()
    try {
      ctx.provide('settings', {
        configure: () => () => {},
        describe: () => [{ ns: 'llm-pi-ai', value: { providers: {
          acme: { models: [{ id: 'm1', headersProfile: 'gw' }] },
        } } }],
      } as never)
      apply(ctx, { profiles: [{ id: 'gw', headers: [
        { name: 'X-Tenant', value: 'custom' }, { name: 'X-Billable', value: 'yes' },
      ] }] })
      const initial = new Headers({ 'X-Tenant': 'profile-wins' })
      const headers = ctx.waterfall('llm-pi-ai/request-headers', {
        provider: model.provider, model: model.id, baseURL: model.baseUrl,
      }, initial, () => initial)
      const stream = streamSimple(model, context, {
        apiKey: 'test-key', headers: Object.fromEntries(headers),
      })
      for await (const _event of stream) { /* drain */ }
    } finally { await ctx.fiber.dispose() }

    expect(captured).toBeDefined()
    expect(captured?.url).toBe('https://gw.example/v1/chat/completions')
    // The custom model headers reached the wire.
    expect(captured?.headers.get('x-billable')).toBe('yes')
    // Name collision: the provider profile's own headers (deployment-owned)
    // win over the per-model custom pick, as enforced by the waterfall listener.
    expect(captured?.headers.get('x-tenant')).toBe('profile-wins')
    // Credential auth is applied by the SDK on top and stays intact.
    expect(captured?.headers.get('authorization')).toBe('Bearer test-key')
    // Harness/pi-ai attribution is present (the plugin never stamps it).
    expect(captured?.headers.get('user-agent')).toBeTruthy()
  })
})
