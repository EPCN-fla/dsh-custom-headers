/**
 * Host half of dsh-custom-headers.
 *
 * Two jobs:
 *   1. Own the `custom-headers` configuration: named profiles of header
 *      name/value rows, validated on every write (ids unique
 *      case-insensitively, names representable as Fetch headers). On DSH
 *      0.4.0-rc.1 this is the plugin entry's volatile `profiles` Config
 *      field, persisted in the profile's cordis patch and edited live.
 *   2. Fill missing request headers through pi-ai's synchronous waterfall.
 *      Provider headers take precedence; Harness stamps attribution last.
 *      No adapter, model or shared header state is modified.
 *
 * @module dsh-custom-headers
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm-pi-ai'
import { attributionHeaders } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-settings'
import Schema from '@deepseek-ai/schemastery'
import { HEADERS_PROFILE_FIELD, PI_AI_NS, PLUGIN_ID } from './constants.js'
import {
  assertValidProfiles,
  isRecord,
  modelProfileIdOf,
  normalizeProfiles,
  profilesFromUnknown,
  resolveProfileHeaders,
  type HeaderProfile,
} from './headers.js'

/** Stable plugin id (cordis plugin name, bundle id, client module id). The cordis row id is `custom-headers`. */
export const name = PLUGIN_ID

/** Hard dependencies: the loader waits for these before calling apply. */
export const inject = ['settings']

/** One header row as persisted. */
interface HeaderEntryWire {
  name: string
  value: string
}

/** One profile as persisted. */
interface HeaderProfileWire {
  id: string
  headers: HeaderEntryWire[]
}

const headerEntry: Schema<HeaderEntryWire> = Schema.object({
  name: Schema.string().required(),
  value: Schema.string().default(''),
})

const headerProfile: Schema<HeaderProfileWire> = Schema.object({
  id: Schema.string().required(),
  headers: Schema.array(headerEntry).default([]),
})

/**
 * A live configuration cell: the target wraps `.volatile()` Config fields in
 * one of these so edits apply without remounting the plugin fiber. The plain
 * value arm remains useful for direct composition-base calls.
 */
export interface VolatileLike<T> {
  get(): T
}

/**
 * Plugin configuration, supplied through the profile's cordis layer (the
 * row's `config:` block): a deployment may seed composition-base profiles
 * here; the user layer merges over them. The field is volatile, so the
 * resolved value arrives as a live {@link VolatileLike} cell whose `get()`
 * reflects user edits on the next call.
 */
export interface Config {
  /** Composition-base header profiles (default none). */
  profiles?: HeaderProfile[] | VolatileLike<HeaderProfile[]>
}

const profilesField: Schema<HeaderProfile[]> = Schema.array(headerProfile).default([])

/** Live-edit the profiles through the target settings service without a remount. */
const liveProfilesField = profilesField.volatile()

/** Schemastery schema: Cordis validates the row config and fills defaults before apply(). */
export const Config = Schema.object({
  profiles: liveProfilesField,
})

/**
 * Read a live configuration cell, or the plain value supplied by a direct
 * composition-base call.
 * @param value - the resolved Config field.
 */
function volatileRead<T>(value: T | VolatileLike<T> | undefined): T | undefined {
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && typeof (value as { get?: unknown }).get === 'function') {
    return (value as VolatileLike<T>).get()
  }
  return value as T | undefined
}

/**
 * Apply the plugin.
 * @param ctx - host context.
 * @param config - the cordis row's config block (composition-base profiles).
 */
export function apply(ctx: Context, config: Config = {}): void {
  const reserved = new Set(Object.keys(attributionHeaders()).map(name => name.toLowerCase()))
  const { settings, fiber } = ctx
  ctx.effect(() => settings.configure({ auto: false }, fiber), 'dsh-custom-headers: settings page policy')
  ctx.on('internal/config', (changedFiber, next) => {
    const candidate = next()
    if (changedFiber === fiber) {
      // `next()` runs Loader interpolation and Schemastery validation. A
      // validated volatile field arrives as a live cell rather than an array;
      // read `.get()` so YAML `!!js` profiles are judged by their resolved value.
      const field = isRecord(candidate) ? candidate['profiles'] : undefined
      const profiles = volatileRead(field)
      assertValidProfiles(profilesFromUnknown(profiles))
    }
    return candidate
  }, { prepend: true })

  ctx.on('llm-pi-ai/request-headers', ({ provider, model }, headers, next) => {
    // Read resolved settings, not just the raw user patch: inherited picks matter too.
    const section = settings.describe().find(row => row.ns === PI_AI_NS)?.value
    const picked = modelProfileIdOf(
      isRecord(section) ? section['providers'] : undefined, provider, model, HEADERS_PROFILE_FIELD,
    )
    if (picked !== undefined) {
      const profiles = normalizeProfiles({ profiles: volatileRead(config.profiles) })
      const custom = resolveProfileHeaders(profiles, picked, reserved)
      for (const [name, value] of Object.entries(custom ?? {})) {
        if (!headers.has(name)) headers.set(name, value)
      }
    }
    return next()
  })
}

export type { CustomHeadersSection, HeaderEntry, HeaderProfile, ProfileIssue } from './headers.js'
