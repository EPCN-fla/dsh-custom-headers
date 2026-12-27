# DSH Custom Headers

[中文](README.md) | English

A plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) that attaches custom HTTP request headers per model.

In real deployments, model requests often don't go straight to the provider — they pass through corporate gateways, self-hosted proxies, or OpenAI-compatible endpoints, which commonly demand extra headers (tenant identifiers, billing tags, custom auth spellings), and the demands can differ per model. This plugin turns that into a **per-model, runtime-editable setting**:

1. Define any number of named *header profiles* — each a list of `name / value` pairs — on this package's detail page under **Plugins**;
2. Pick a profile for a model from a dropdown in the model catalog under **Settings → Models**;
3. From then on, every call to that model has the profile resolved and its headers stamped onto the request just before the pi-ai adapter dispatches it. The plugin reads live settings, so edits and pick changes reach the very next request — no restart needed.

The plugin has two halves: the host half owns the `custom-headers` configuration (write-time validation, persistence) and the LLM dispatch injection; the Web client half contributes the configuration card and the per-model dropdown. Everything is stored in DSH's own configuration layer (the profile's cordis patch) — no external storage — and unpicking or deleting a profile restores the original behavior on the next call, leaving no trace.

## Why

DSH's provider profile already supports `headers`, but they apply to the **whole provider route** and cannot distinguish between models on the same route. Per-model headers, however, are a common real-world need:

- **Corporate gateways / self-hosted proxies**: the gateway identifies tenants and splits billing via headers like `X-Tenant` or `X-Billable`; different models may belong to different tenants or cost centers and need different values.
- **Non-standard demands of OpenAI-compatible endpoints**: many compatible endpoints (self-hosted vLLM, one-api, various relays) refuse to serve without extra identification headers, or a custom-spelled auth header.
- **Gradual rollouts and traffic steering**: tag a specific model's requests with a marker header so the upstream proxy routes that traffic to a canary deployment or a standby cluster.
- **Debugging and observability**: attach tracing/debug headers so one model's calls can be filtered out of the gateway logs on their own.

Putting these headers in the provider profile sprays them over every model on the route; baking them into custom adapter code makes them impossible to tune through settings. This plugin fills the gap in between: per-model granularity, configured visually at runtime.

## Features

- **Named header profiles**: each profile has an ID plus any number of `header-name` / `value` pairs. IDs must be unique case-insensitively (`Gateway` and `gateway` name the same profile).
- **Persistent configuration**: profiles live under the `custom-headers` name (in the profile's cordis patch under this plugin row's `config`) and survive restarts. Every write is validated on the Host; invalid data (duplicate IDs, header names/values Fetch cannot represent) is refused and reported verbatim.
- **Per-model selection**: in **Settings → Models → the target provider (click Edit to open its card) → Models → a model row's Model options disclosure**, each expanded model row shows a **Request headers** dropdown (`Default` plus every profile ID) inside that disclosure. The pick is stored as the `headersProfile` field on the model's `llm-pi-ai` settings row and persists with the document.
- **Applied at call time**: when the model is called, the plugin resolves the profile and stamps the headers onto the request just before the pi-ai adapter dispatches it. Switching back to `Default` — or deleting the profile — restores the original behavior on the very next call.

## Installation

The correspondence matrix between plugin versions and DSH versions is as follows:

| Plugin version | Minimum compatible DSH version | Highest compatible DSH version |
| --- | --- | --- |
| 0.7.0 | 0.4.0-rc.1 | 0.4.0-rc.1 |
| 0.6.3 | 0.3.0-rc.1 | 0.3.0-rc.5 |
| 0.6.2 | 0.3.0-rc.1 | 0.3.0-rc.4 |
| 0.6.1 | 0.3.0-rc.1 | 0.3.0-rc.2 |
| 0.6.0 | 0.3.0-rc.1 | 0.3.0-rc.1 |
| 0.5.2 | 0.2.2-rc.2 | 0.2.2-rc.5 |
| 0.5.1 | 0.2.2-rc.2 | 0.2.2-rc.3 |
| 0.5.0 | 0.2.2-rc.2 | 0.2.2-rc.2 |
| 0.4.4 | 0.1.5-rc.2 | 0.2.2-rc.1 |
| 0.4.3 | 0.1.5-rc.2 | 0.2.1-rc.5 |
| 0.4.2 | 0.1.5-rc.2 | 0.2.1-rc.4 |
| 0.4.1 | 0.1.5-rc.2 | 0.2.1-rc.3 |
| 0.4.0 | 0.1.5-rc.2 | 0.2.1-rc.3 |
| 0.3.0 | 0.1.5-rc.2 | 0.2.0-rc.2 |
| 0.2.0 | 0.1.5-rc.2 | 0.1.7-rc.1 |
| 0.1.0 | 0.1.5-rc.2 | 0.1.5-rc.3 |

**0.7.0 only supports DSH `0.4.0-rc.1` and requires Node.js `^24.22.3 || >=26.13.1`. Keep plugin `0.6.3` if you use DSH `0.3.0-rc.1` through `0.3.0-rc.5`.**

All three options use the DSH CLI to add the plugin to a given profile (`web` in the examples; substitute as needed). The bundled `cordis.patch.yml` is picked up by the composer, which mounts the host half and lets the Host's client-modules table serve `lib/client.js` to the Web client under `/plugins/` (the boot manifest and HMR graph reference the combo resource `/plugins/??dsh-custom-headers/client.js&rev=...`) — no extra configuration wiring needed after install.

### From npm

```sh
dsh plugin --profile web add dsh-custom-headers
```

### From GitHub

```sh
dsh plugin --profile web add github:EPCN-fla/dsh-custom-headers
```

When installed from a git source, npm runs the package's `prepare` script to build it automatically (requires Node `^24.22.3 || >=26.13.1`).

### From tarball

```sh
git clone https://github.com/EPCN-fla/dsh-custom-headers.git
cd dsh-custom-headers
npm ci --legacy-peer-deps=false  # install exactly from the lockfile without pruning peer entries
npm run build
npm pack        # produces dsh-custom-headers-<version>.tgz
dsh plugin --profile web add ./dsh-custom-headers-<version>.tgz
```

### Local development

During development you can also point the CLI at the working-copy directory; re-run `npm run build` after each change:

```sh
dsh plugin --profile web add /absolute/path/to/dsh-custom-headers
```

Restart DSH Web after installing. Confirm the load: `dsh --profile web --dump-config | grep custom-headers`.

## Usage

### 1. Create a header profile

Open the **Plugins** page and the **dsh-custom-headers** detail page (it opens on the **Settings** tab by default; if you are on **Overview**, switch to **Settings** first). The **Custom headers** card sits in the package configuration section at the top of that panel, above the row list. The card is **collapsed by default**; click its title and description to expand or collapse it.

Expand the card, then:

1. Click **Add profile**; each profile is its own section inside the card — **collapsed by default, showing only its ID**. Click the ID row to expand it.
2. While expanded, edit the **ID** (e.g. `gateway`), and click **+ Add header** to add `header-name` / `value` rows; the row's **−** button removes a row, **Delete profile** removes the whole profile.
3. Click **Save**. While the draft is invalid (empty ID, duplicate ID, unrepresentable header name/value), the save button stays disabled and the offending field is flagged inline. A successful save collapses the card and its profiles; a failed save keeps the card expanded and preserves the draft.

### 2. Pick a profile for a model

Open **Settings → Models**, click **Edit** on the target provider card to open its editor, and expand a model's **Model options** disclosure in the **Models** list — the **Request headers** dropdown folds together with the model options and appears on a full-width row below **Context window**, **Max output tokens**, and the input-type / reasoning controls:

- **Default**: no custom headers (the initial state).
- A profile ID: subsequent calls to that model carry the profile's headers.

> The dropdown is disabled on unsaved rows (a create card's draft route or a not-yet-saved model row); save the provider first.

### 3. Effective timing and precedence

- Headers are resolved from live settings on **every call**: edits and pick changes reach the next request without a restart.
- On a name collision (case-insensitive), the provider profile's own `headers` **win over** this plugin's per-model headers, and Harness attribution (`User-Agent`) is always owned by Harness — same-named custom entries are filtered out.
- Credential auth headers (`Authorization`, `x-api-key`) are set by the SDK from the provider's credential. To authenticate through a custom scheme, use a custom header name (e.g. a gateway's `X-Api-Key` spelling) and be aware that sharing the credential header's name may be overridden by the SDK.

## Storage format

The user layer under the `custom-headers` name lives in the profile's cordis patch under this plugin row's `config`:

```yaml
custom-headers:
  profiles:
    - id: gateway
      headers:
        - name: X-Tenant
          value: acme
        - name: X-Trace-Id
          value: "1"
```

The per-model pick (under `llm-pi-ai`; written by the dropdown, no hand-editing needed):

```yaml
llm-pi-ai:
  providers:
    acme:
      models:
        - id: my-model
          headersProfile: gateway
```

A deployment may also seed composition-base profiles through the plugin's cordis row `config:` block:

```yaml
- id: custom-headers
  name: dsh-custom-headers
  config:
    profiles:
      - id: gateway
        headers:
          - name: X-Tenant
            value: acme
```

## Scope and known limitations

- Only calls served by the **pi-ai adapter** (`llm-pi-ai` provider routes, including hand-declared custom providers) are affected; other adapter families (e.g. `deepseek-official`) do not pass through this dispatch path and picks are not applied to them.
- Headers apply to the model's **actual LLM requests**. Configuration-time discovery ("fetch model list from the endpoint") keeps using the provider profile's own headers and does not attach per-model picks.
- The dropdown is injected into the official Models page's per-row **Model options** disclosure through DOM anchors because the official slot contract offers no per-model-row extension point. The injector is defensive against the DSH `0.4.0-rc.1` page structure (the disclosure label is resolved through the host's dictionary, and controls inside the disclosure may vary with host capabilities): if the official structure changes, the plugin simply stops injecting and leaves the page untouched.
- The picker writes only explicit `models` rows in `llm-pi-ai`. Rows inherited entirely from an installed catalog without a writable explicit model entry remain disabled; the plugin does not guess a `modelOverrides` write target.
- Repeated header names within one profile resolve last-wins, case-insensitively (Fetch `Headers` semantics).

## Development

```sh
npm ci --legacy-peer-deps=false  # install from the lockfile and enforce host peers; do not substitute npm install for routine setup/builds
npm run typecheck  # typecheck
npm test           # vitest: unit / DOM injection / component / real pi-ai wire tests
npm run test:scripts # CI matrix, failure summaries and release-gate tests
npm run build      # emit lib/index.js (host), lib/client.js (web), type declarations
npm run pack:check # pack and strictly consume the artifact and public types with the exact cohort
```

All tests live in `tests/`:

| File | Coverage |
|---|---|
| `tests/headers.spec.ts` | Validation, normalization, resolution, and model-row pick reading (pure logic) |
| `tests/host.spec.ts` | DSH 0.4.0-rc.1 settings seam (volatile config), `llm-pi-ai/request-headers` waterfall, request isolation, precedence and teardown |
| `tests/loader-config.spec.ts` | Real Cordis Loader lifecycle: volatile updates without remounting, YAML `!!js` config validation and teardown |
| `tests/client-remote.spec.ts` | Real Cordis 4.3 fiber: `remote:settings` inject wait, `ctx.remote.settings` resolution, remote-event subscription and teardown |
| `tests/cohort.spec.ts` | Exact `0.4.0-rc.1` peer/`engines.dsh` ranges (no other version admitted under `includePrerelease`) and lockfile cohort purity |
| `tests/pi-ai-wire.spec.ts` | Real pi-ai openai-completions wire: waterfall headers reach the request, collision precedence, auth intact |
| `tests/ops.spec.ts` | Client settings seams (pick conflict retry, whole-draft CAS, refusal pass-through, blank-row cleanup) |
| `tests/injector.spec.ts` | Model-row discovery, idempotent/self-healing injection, async generations, draft identity, language anchors |
| `tests/register.spec.ts` | Card slot registration and real apply() DOM lifecycle (input rescanning, dispose invalidation) |
| `tests/card.spec.tsx` | Configuration card: default/save-triggered collapse, expansion, editing, validation gating, save/discard, load races, read-only |
| `tests/select.spec.tsx` | Dropdown: options, writes, missing-profile display, canonical IDs, visible status, disabled states, Chinese copy |

CI runs only for PRs and `v*` tag pushes. PRs read every exact DSH/Cordis/Schemastery cohort from `package.json` → `dshCompatibility`, select its dependencies, and run static, unit and package checks on Node `24.22.3`. Tags independently run release gates, an explicit build, and npm OIDC publishing without repeating tests. CI does not upload artifacts or create GitHub Releases.

## License

[MIT](LICENSE)
