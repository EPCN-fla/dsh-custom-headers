/**
 * DOM injector tests: model-row discovery through the official anchors,
 * idempotent reconciliation, route resolution (edit card, create card,
 * display-name-only cards), staged rows, and unmounting on page teardown.
 */

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createScanState, reconcile, routeOfCard, type HostLabels, type SelectMountProps } from '../src/client/injector.js'
import type { SettingsJoin } from '../src/client/types.js'
import { CUSTOM_HEADERS_NS, HEADERS_PROFILE_FIELD, PI_AI_NS } from '../src/constants.js'

const LABELS: HostLabels = {
  capacity: ['Model options'],
  modelId: ['Model ID'],
  routeId: ['Provider ID'],
}

const t = (key: string): string => key

/**
 * One edit card with model rows, mirroring the official Models page DOM:
 * `li.rowCard` renders `.rowHead` (`.rowName` plus `.editorRoute` when the
 * route key differs from the display name) around an inner `div.editor` whose
 * own title is hidden (`hideTitle: true`). Rows are rendered EXPANDED by
 * default (the official page mounts `.modelAdvanced` only while expanded);
 * pass `{id, collapsed}` to render a folded row with no disclosure container.
 * Options can add the reasoning-level controls DSH 0.3.0-rc.1 through rc.5
 * render in the same disclosure, `inlineHeader` to model a legacy card whose
 * title tags sit inside `div.editor`, and `omitRouteTag` for a route whose
 * provider id equals its display name.
 */
function editCardHtml(
  route: string,
  displayName: string,
  modelIds: Array<string | { id: string; collapsed: true }>,
  options?: { disclosureLabel?: string; reasoning?: boolean; inlineHeader?: boolean; omitRouteTag?: boolean },
): string {
  const disclosureLabel = options?.disclosureLabel ?? 'Model options'
  const rows = modelIds.map((entry, index) => {
    const id = typeof entry === 'string' ? entry : entry.id
    const collapsed = typeof entry !== 'string' && entry.collapsed === true
    const reasoning = options?.reasoning === true
      ? `<div class="xmodelReasoning" role="group" aria-label="Reasoning levels ${index + 1}">
          <select aria-label="Level 1"><option>low</option></select>
          <input aria-label="low API value" value="low" />
        </div>`
      : ''
    const advanced = `<div class="xmodelAdvanced"><label class="xmodelField"><span>Context window</span><input aria-label="Context window 1" /></label>${reasoning}</div>`
    return `
    <div class="xmodelEntry">
      <div class="xmodelRow">
        <input aria-label="Model ID ${index + 1}" value="${id}" />
        <input aria-label="Display name ${index + 1}" value="" />
        <button aria-label="${disclosureLabel} ${index + 1}"></button>
      </div>
      ${collapsed ? '' : advanced}
    </div>`
  }).join('')
  const routeTag = options?.omitRouteTag === true ? '' : `<span class="xeditorRoute">${route}</span>`
  if (options?.inlineHeader === true) {
    return `
    <div class="xrowCard xrowCardOpen">
      <div class="xeditor">
        <span class="xeditorTitle">${displayName}</span>
        ${routeTag}
        ${rows}
      </div>
    </div>`
  }
  return `
    <li class="xrowCard xrowCardOpen">
      <div class="xrowHead">
        <span class="xrowName">${displayName}</span>
        ${routeTag}
      </div>
      <div class="xeditor">
        <section class="xfold">${rows}</section>
      </div>
    </li>`
}

/** A custom-route create card mirroring ModelsSection's `.addCard` > `.addPanel` > `div.editor` nesting. */
function createCardHtml(routeId: string, modelIds: string[]): string {
  const rows = modelIds.map((id, index) => `
    <div class="xmodelEntry">
      <div class="xmodelRow">
        <input aria-label="Model ID ${index + 1}" value="${id}" />
        <button aria-label="Model options ${index + 1}"></button>
      </div>
      <div class="xmodelAdvanced"></div>
    </div>`).join('')
  return `
    <div class="xaddCard">
      <div class="xaddPanel">
        <div class="xeditor">
          <div class="xfield"><input aria-label="Provider ID" value="${routeId}" /></div>
          <section class="xfold">${rows}</section>
        </div>
      </div>
    </div>`
}

interface MountRecord {
  props: SelectMountProps
  renders: SelectMountProps[]
  unmounted: boolean
}

function makeDeps(join: SettingsJoin) {
  const mounted = new Map<HTMLElement, MountRecord>()
  const deps = {
    describeNamespace: vi.fn(async () => join),
    t,
    labels: () => LABELS,
    mount(rowLine: HTMLElement, props: SelectMountProps) {
      const record: MountRecord = { props, renders: [props], unmounted: false }
      const wrapper = document.createElement('div')
      wrapper.dataset['plugin'] = 'dsh-custom-headers'
      rowLine.appendChild(wrapper)
      mounted.set(rowLine, record)
      return {
        unmount: () => { record.unmounted = true; wrapper.remove(); mounted.delete(rowLine) },
        render: (next: SelectMountProps) => { record.props = next; record.renders.push(next) },
      }
    },
  }
  return { deps, mounted }
}

function makeJoin(options?: {
  providers?: unknown
  profiles?: unknown
  writable?: boolean
}): SettingsJoin {
  return {
    piAi: { ns: PI_AI_NS, value: { providers: options?.providers ?? {} }, revision: 1 } as never,
    customHeaders: { ns: CUSTOM_HEADERS_NS, value: { profiles: options?.profiles ?? [] }, revision: 1 } as never,
    writable: options?.writable ?? true,
  }
}

/** Let the folded describe promise and its .then chain settle. */
async function flush(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

const PROVIDERS = {
  acme: {
    displayName: 'Acme',
    models: [{ id: 'm1', [HEADERS_PROFILE_FIELD]: 'gw' }, { id: 'm2' }],
  },
}
const PROFILES = [{ id: 'gw', headers: [{ name: 'X-Tenant', value: 'acme' }] }]

describe('reconcile', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('mounts one picker per saved model row with its stored pick', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1', 'm2'])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()

    expect(mounted.size).toBe(2)
    const [first, second] = [...mounted.values()]
    expect(first?.props.route).toBe('acme')
    expect(first?.props.modelId).toBe('m1')
    expect(first?.props.value).toBe('gw')
    expect(first?.props.profiles).toEqual([{ id: 'gw' }])
    expect(first?.props.staged).toBe(false)
    expect(second?.props.modelId).toBe('m2')
    expect(second?.props.value).toBeUndefined()
  })

  it('mounts alongside the DSH 0.3.0-rc.1 through rc.5 reasoning controls with the exact model identity', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1'], {
      disclosureLabel: 'Model options',
      reasoning: true,
    })
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    deps.labels = () => ({ ...LABELS, capacity: ['Model options'] })
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()

    const disclosure = document.querySelector<HTMLElement>('.xmodelAdvanced')!
    expect(disclosure.querySelector('.xmodelReasoning')).not.toBeNull()
    expect(mounted.get(disclosure)?.props).toMatchObject({
      route: 'acme',
      modelId: 'm1',
      value: 'gw',
      staged: false,
    })
  })

  it('is idempotent: a second scan with the same document re-renders nothing', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1'])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect(mounted.size).toBe(1)
    expect([...mounted.values()][0]?.renders).toHaveLength(1)
  })

  it('deduplicates a row matched by repeated or aliased disclosure labels', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1'])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    deps.labels = () => ({ ...LABELS, capacity: ['Model options'] })
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect([...mounted.values()][0]?.renders).toHaveLength(1)
    expect([...mounted.values()][0]?.props.index).toBe(0)
  })

  it('ignores a describe result invalidated before it resolves', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1'])
    let resolve!: (join: SettingsJoin) => void
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    deps.describeNamespace = vi.fn(() => new Promise<SettingsJoin>(done => { resolve = done }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    ;(state as unknown as { generation: number }).generation += 1
    state.describePromise = undefined
    resolve(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    await flush()
    expect(mounted.size).toBe(0)
    expect(state.mounted.size).toBe(0)
  })

  it('retries a resolved but unsuccessful describe on the next scan', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1'])
    const unavailable: SettingsJoin = { piAi: undefined, customHeaders: undefined, writable: false }
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    deps.describeNamespace = vi.fn()
      .mockResolvedValueOnce(unavailable)
      .mockResolvedValueOnce(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect(mounted.size).toBe(0)

    // No pushed invalidation is assumed: an ordinary later scan must recover.
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect(deps.describeNamespace).toHaveBeenCalledTimes(2)
    expect(mounted.size).toBe(1)
    expect([...mounted.values()][0]?.props.readOnly).toBe(false)
  })

  it('re-renders in place when the stored pick changes', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1'])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()

    deps.describeNamespace = vi.fn(async () => makeJoin({
      providers: { acme: { displayName: 'Acme', models: [{ id: 'm1' }] } },
      profiles: PROFILES,
    }))
    state.describePromise = undefined
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    const record = [...mounted.values()][0]
    expect(record?.renders).toHaveLength(2)
    expect(record?.props.value).toBeUndefined()
    expect(record?.unmounted).toBe(false)
  })

  it('unmounts pickers whose rows left the page', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1'])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect(mounted.size).toBe(1)

    document.body.innerHTML = '<div class="xeditor"></div>'
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect(mounted.size).toBe(0)
    expect(state.mounted.size).toBe(0)
  })

  it('keeps a renamed row staged even when the draft id names another saved model', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1'])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    document.querySelector<HTMLInputElement>('input[aria-label^="Model ID"]')!.value = 'm2'
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    const record = [...mounted.values()][0]
    expect(record?.props.modelId).toBe('m2')
    expect(record?.props.staged).toBe(true)
  })

  it('adopts a newly saved row id without enabling a later unsaved rename', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m3'])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect([...mounted.values()][0]?.props.staged).toBe(true)

    deps.describeNamespace = vi.fn(async () => makeJoin({
      providers: { acme: { models: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] } },
      profiles: PROFILES,
    }))
    state.describePromise = undefined
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect([...mounted.values()][0]?.props.staged).toBe(false)

    document.querySelector<HTMLInputElement>('input[aria-label^="Model ID"]')!.value = 'm2'
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect([...mounted.values()][0]?.props.staged).toBe(true)
  })

  it('remounts when the wrapper is removed but the disclosure remains', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1'])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    const disclosure = document.querySelector<HTMLElement>('.xmodelAdvanced')!
    const first = mounted.get(disclosure)!
    const wrapper = disclosure.querySelector<HTMLElement>('[data-plugin]')!
    // makeDeps does not create the DOM wrapper, so add the same guard the real mount does.
    wrapper.remove()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect(first.unmounted).toBe(true)
    expect(mounted.get(disclosure)).not.toBe(first)
  })

  it('accepts disclosure labels containing selector syntax', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1'])
    document.querySelector('button[aria-label^="Model options"]')!.setAttribute('aria-label', 'Model "options 1')
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    deps.labels = () => ({ ...LABELS, capacity: ['Model "options'] })
    const state = createScanState()
    expect(() => reconcile(document.body, deps, state, 'dsh-custom-headers')).not.toThrow()
    await flush()
    expect(mounted.size).toBe(1)
  })

  it('marks create-card rows staged (disabled picker, no write target)', async () => {
    document.body.innerHTML = createCardHtml('newroute', ['draft-model'])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    const record = [...mounted.values()][0]
    expect(record?.props.route).toBe('newroute')
    expect(record?.props.staged).toBe(true)
    expect(record?.props.value).toBeUndefined()
  })

  it('marks a typed-but-unsaved model row on a saved route staged', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1', 'm3'])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    const byModel = new Map([...mounted.values()].map(record => [record.props.modelId, record.props]))
    expect(byModel.get('m1')?.staged).toBe(false)
    expect(byModel.get('m3')?.staged).toBe(true)
  })

  it('folds with the disclosure: a collapsed row carries no picker until expanded', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', [{ id: 'm1', collapsed: true }])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    // The row is on the page (its Model options anchor matched) but collapsed:
    // no disclosure container, no picker.
    expect(mounted.size).toBe(0)

    // Expanding renders the disclosure; the next scan mounts the picker.
    const row = document.querySelector('.xmodelEntry')!
    row.insertAdjacentHTML('beforeend', '<div class="xmodelAdvanced"></div>')
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect(mounted.size).toBe(1)
    expect([...mounted.values()][0]?.props.modelId).toBe('m1')
  })

  it('unmounts the picker when the row is collapsed again', async () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', ['m1'])
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    const state = createScanState()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect(mounted.size).toBe(1)

    document.querySelector('.xmodelAdvanced')!.remove()
    reconcile(document.body, deps, state, 'dsh-custom-headers')
    await flush()
    expect(mounted.size).toBe(0)
    expect(state.mounted.size).toBe(0)
  })

  it('does nothing when no model row is on the page', async () => {
    document.body.innerHTML = '<div>chat content</div>'
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    reconcile(document.body, deps, createScanState(), 'dsh-custom-headers')
    await flush()
    expect(mounted.size).toBe(0)
    expect(deps.describeNamespace).not.toHaveBeenCalled()
  })

  it('follows the active language anchors', async () => {
    document.body.innerHTML = `
      <div class="xeditor">
        <span class="xeditorTitle">Acme</span>
        <span class="xeditorRoute">acme</span>
        <div class="xmodelEntry">
          <div class="xmodelRow">
            <input aria-label="模型 ID 1" value="m1" />
            <button aria-label="模型选项 1"></button>
          </div>
          <div class="xmodelAdvanced"></div>
        </div>
      </div>`
    const { deps, mounted } = makeDeps(makeJoin({ providers: PROVIDERS, profiles: PROFILES }))
    deps.labels = () => ({ capacity: ['模型选项', 'Model options'], modelId: ['模型 ID', 'Model ID'], routeId: ['提供方 ID', 'Provider ID'] })
    reconcile(document.body, deps, createScanState(), 'dsh-custom-headers')
    await flush()
    expect(mounted.size).toBe(1)
    expect([...mounted.values()][0]?.props.modelId).toBe('m1')
  })

  it('mounts inside an official edit card whose header is hoisted to li.rowCard outside div.editor (issue #17)', async () => {
    document.body.innerHTML = editCardHtml('zhipu-custom', '智谱 GLM', ['glm-5.4'], { disclosureLabel: '模型选项', reasoning: true })
    const providers = {
      'zhipu-custom': { displayName: '智谱 GLM', models: [{ id: 'glm-5.4', [HEADERS_PROFILE_FIELD]: 'glm-profile' }] },
    }
    const { deps, mounted } = makeDeps(makeJoin({
      providers,
      profiles: [{ id: 'glm-profile', headers: [{ name: 'X-Custom-Test', value: 'hello' }] }],
    }))
    deps.labels = () => ({ capacity: ['模型选项', 'Model options'], modelId: ['模型 ID', 'Model ID'], routeId: ['Provider ID'] })
    reconcile(document.body, deps, createScanState(), 'dsh-custom-headers')
    await flush()

    expect(mounted.size).toBe(1)
    const record = [...mounted.values()][0]
    expect(record?.props).toMatchObject({ route: 'zhipu-custom', modelId: 'glm-5.4', value: 'glm-profile', staged: false })
    const disclosure = document.querySelector<HTMLElement>('.xmodelAdvanced')!
    expect(record?.props && disclosure.contains(disclosure.querySelector('[data-plugin="dsh-custom-headers"]')!)).toBe(true)
    expect(disclosure.closest('.xeditor')?.querySelector('.xeditorRoute')).toBeNull()
  })

  it('mounts on a saved edit card with reasoning rows and resolves an unsaved second model as staged', async () => {
    document.body.innerHTML = editCardHtml('zhipu-custom', '智谱 GLM', ['glm-5.4', 'glm-5.4-air'], { disclosureLabel: '模型选项', reasoning: true })
    const providers = { 'zhipu-custom': { displayName: '智谱 GLM', models: [{ id: 'glm-5.4' }] } }
    const { deps, mounted } = makeDeps(makeJoin({ providers, profiles: PROFILES }))
    deps.labels = () => ({ capacity: ['模型选项', 'Model options'], modelId: ['模型 ID', 'Model ID'], routeId: ['Provider ID'] })
    reconcile(document.body, deps, createScanState(), 'dsh-custom-headers')
    await flush()

    expect(mounted.size).toBe(2)
    const byModel = new Map([...mounted.values()].map(record => [record.props.modelId, record.props]))
    expect(byModel.get('glm-5.4')).toMatchObject({ route: 'zhipu-custom', staged: false })
    expect(byModel.get('glm-5.4-air')).toMatchObject({ route: 'zhipu-custom', staged: true })
  })

  it('resolves a route key that equals its display name when the official card omits editorRoute', async () => {
    document.body.innerHTML = editCardHtml('acme', 'acme', ['m1'], { omitRouteTag: true })
    const providers = { acme: { displayName: 'acme', models: [{ id: 'm1' }] } }
    const { deps, mounted } = makeDeps(makeJoin({ providers, profiles: PROFILES }))
    reconcile(document.body, deps, createScanState(), 'dsh-custom-headers')
    await flush()
    expect(mounted.size).toBe(1)
    expect([...mounted.values()][0]?.props.route).toBe('acme')
  })
})

describe('routeOfCard', () => {
  it('resolves the route of an official rowCard from either the rowCard or its inner editor element', () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', [])
    const rowCard = document.querySelector<HTMLElement>('.xrowCard')!
    const innerEditor = document.querySelector<HTMLElement>('.xeditor')!
    expect(rowCard).not.toBe(innerEditor)
    expect(routeOfCard(rowCard, PROVIDERS, LABELS)).toEqual({ route: 'acme', staged: false })
    expect(routeOfCard(innerEditor, PROVIDERS, LABELS)).toEqual({ route: 'acme', staged: false })
  })

  it('supports legacy cards that render the title and route tag inside div.editor', () => {
    document.body.innerHTML = editCardHtml('acme', 'Acme', [], { inlineHeader: true })
    const card = document.querySelector<HTMLElement>('.xeditor')!
    expect(routeOfCard(card, PROVIDERS, LABELS)).toEqual({ route: 'acme', staged: false })
  })

  it('resolves a create card by its typed Provider ID only while unknown', () => {
    document.body.innerHTML = createCardHtml('fresh', [])
    const card = document.querySelector<HTMLElement>('.xaddCard')!
    expect(routeOfCard(card, PROVIDERS, LABELS)).toEqual({ route: 'fresh', staged: true })
    // A saved route id in the Provider ID input is not a create card.
    expect(routeOfCard(card, { ...PROVIDERS, fresh: { models: [] } }, LABELS)).toBeUndefined()
  })

  it('prefers a bare exact route key over another route\'s display name', () => {
    document.body.innerHTML = '<div class="xrowCard"><span class="xrowName">acme</span></div>'
    const card = document.querySelector<HTMLElement>('.xrowCard')!
    const providers = { 'gw-1': { displayName: 'acme', models: [] }, acme: { models: [] } }
    expect(routeOfCard(card, providers, LABELS)).toEqual({ route: 'acme', staged: false })
  })

  it('falls back to the display-name title and the bare route-key title', () => {
    document.body.innerHTML = '<div class="xrowCard"><span class="xrowName">Acme</span></div>'
    const card = document.querySelector<HTMLElement>('.xrowCard')!
    expect(routeOfCard(card, PROVIDERS, LABELS)).toEqual({ route: 'acme', staged: false })

    document.body.innerHTML = '<div class="xrowCard"><span class="xrowName">noname-route</span></div>'
    const card2 = document.querySelector<HTMLElement>('.xrowCard')!
    const providers = { 'noname-route': { models: [] } }
    expect(routeOfCard(card2, providers, LABELS)).toEqual({ route: 'noname-route', staged: false })
  })
})
