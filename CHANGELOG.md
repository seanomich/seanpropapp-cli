# Changelog

All notable changes to this CLI are recorded here. The format is loosely Keep a Changelog; we add structure once the release cadence demands it.

## 0.1.0-beta.20

### Added

- **Codex runs the model the app asks for.** A `gpt-*` model id on a `/v1/messages` request is passed to `codex exec -m`, with the optional `reasoning_effort` as `-c model_reasoning_effort=`. Both apply to that run only: `~/.codex/config.toml` is never changed. Any other model id leaves Codex on its configured model, as before. (#16, proposition-app#735)
- **The handshake reports the models Codex can run** for the signed-in account (`providers.codex.models`, from `codex debug models`). It is omitted when Codex cannot say. Codex refuses any id outside this list, so the app chooses from it.
- **`provider` on a request** (`claude` or `codex`) runs it on that CLI when both are installed. (#16)
- **`model` on the closing `message_delta`**: the model Claude Code reports it ran. (#29)

### Fixed

- **A Codex failure now says why.** Codex reports a refused model on stdout and leaves stderr with "Reading prompt from stdin...", which is what the app used to show.

### Security

- **Dependencies updated to clear every known advisory**, including critical ones in `cross-spawn` and `proxy-addr`. `zod` moves from 3 to 4, so a rejected request's error text is worded slightly differently.

Verified against the real `codex` binary: codex-cli 0.144.4 (GPT-5.6 Terra) and 0.179.0 (GPT-6.3 Astra at `max`). An old Codex lists only old models, so updating Codex can be what makes a newer one available.

## 0.1.0-beta.19

### Added

- **Live web research in module runs.** When the app sends `research` on a `/v1/messages` request, the Claude provider starts Claude Code with its WebSearch and WebFetch tools permitted (`--tools "WebSearch,WebFetch"`, so a research run still cannot read files or run commands) and re-emits what the CLI did in the wire shape the Anthropic Messages API uses for its server-side web tools: `server_tool_use`, `web_search_tool_result` and `web_fetch_tool_result` blocks, followed by the final answer as the only text. The app builds its retrieval ledger from those blocks. Only URLs, titles and retrieval times are forwarded, never page content. A fetch that returned a non-2xx status is reported as `url_not_accessible`: Claude Code reports a 404 as an ordinary tool result, so reading only `is_error` would have recorded an unread page as a retrieved source. (proposition-app#716)
- **`capabilities.research` in the handshake** lists the installed providers that can research (`["claude"]`). Codex is not listed yet.

### Unchanged

- A request WITHOUT `research` spawns Claude with exactly the arguments beta.18 used, pinned by a test. The search and fetch budgets are advisory on the bridge (the app states them in the prompt): Claude Code has no per-tool call cap.

Verified against the real `claude` binary (Claude Code 2.1.285): a research run on Haiku searched, fetched a page, and returned an answer citing the fetched URL in about 16 seconds.

## 0.1.0-beta.18

### Fixed

- **A module run could be replaced by a tool-permission message.** The bridge started `claude --print` with the user's full MCP configuration, including claude.ai connectors. With the SeanPropApp connector connected, a prompt such as "Run the Company Context module" led the model to call that tool, which cannot be approved in a non-interactive run, and the reply ("The SeanPropApp tool requires permission to run...") was saved as the module output and fed downstream. Module runs now start Claude with `--strict-mcp-config` and an empty MCP config, and with `ENABLE_CLAUDEAI_MCP_SERVERS=false`. (#39)
- **The user's own Claude Code context leaked into module runs.** The CLI inherited the folder the bridge was launched from and the user's personal settings (CLAUDE.md, plugins), which could steer a run (from inside a code repo, a module answered about that codebase). Module runs now use an empty working directory and skip the user setting source; authentication is unaffected.

Verified against the real `claude` binary: without the flags the model lists the SeanPropApp and other claude.ai connector tools; with them it lists none, and three consecutive runs of the triggering prompt, launched from inside a code repo, all returned analysis.

## 0.1.0-beta.17

### Fixed

- **Bridge Max ran Sonnet while the app said Fable.** `mapToClaudeCliModel` matched model ids by substring and sent anything without "opus" or "haiku" to `sonnet`, so proposition-app's Max tier (`claude-fable-5`, now `claude-fable-5-1`) ran Sonnet on the subscription while the output's provenance named Fable. The same mapping collapsed the Deep fallback rungs (`claude-opus-5`, `claude-opus-4-8`) back to `opus`, so a fallback retried the same alias. Full `claude-*` ids now pass to `claude --model` verbatim; the bare aliases and the legacy `subscription` fallback are unchanged. An id the installed Claude Code does not know fails with the CLI's own explanation instead of silently running a different model. Verified against the real CLI: a Max request spawns `--model claude-fable-5-1`. The shared bridge contract fixture gains the Max tier and the ladder ids. (proposition-app#708)

## 0.1.0-beta.7

### Fixed

- **Module re-runs through the bridge returned a stub instead of analysis ("there's nothing above to regenerate or incorporate").** The Claude provider piped only the *last* user message to `claude --print` (`lastUserText`), silently discarding all assistant turns and earlier user turns. proposition-app's module RE-RUN packs the prior output and the user's corrections into earlier turns and ends with a short "regenerate from the conversation above" instruction — so the model received that instruction with no conversation, and refused. `buildClaudePrompt(req)` now sends a single user turn verbatim (unchanged for first runs and chat) and flattens multi-turn conversations into a role-labeled `Human:`/`Assistant:` transcript so the full context reaches the model. `codex.ts` was unaffected (it already serialized the full message array). Regression tests + a multi-turn case in the shared bridge contract fixture. (proposition-app#446, #8)

## 0.1.0-beta.6

### Added

- **`SEANPROPAPP_URL` env override to pair against a local dev app.** The connect/pair/sample flows hardcoded `https://prop.seanoneill.com`, so running the CLI on a dev machine always opened production, blocking real end-to-end bridge testing on localhost. `appBaseUrl()` now reads `SEANPROPAPP_URL` (defaults to production, trailing slash trimmed); `pairUrl()` and the sample URL use it. Usage: `SEANPROPAPP_URL=http://localhost:3000 npx @seanpropapp/cli connect`. Production behavior is unchanged when the variable is unset. (#5)

## 0.1.0-beta.5

### Fixed

- **`claude --model subscription` was rejected by Claude CLI with "It may not exist or you may not have access to it."** proposition-app's `src/lib/llm/models.ts` emits the literal `subscription` as the model name for all three local_bridge tiers; the bridge was passing it straight through. Claude CLI only accepts `opus`, `sonnet`, or `haiku`. Added `mapToClaudeCliModel(model)` which translates the bare tier names verbatim, Anthropic API model IDs (claude-opus-4-7 etc) by substring, and defaults anything else, including the literal `subscription`, to `sonnet`. Future client-side change will start sending tier-specific names; the mapping stays as a safety net.

## 0.1.0-beta.4

### Fixed

- **Streaming `POST /v1/messages` and `POST /v1/chat/completions` responses were blocked by Chrome with "No 'Access-Control-Allow-Origin' header is present on the requested resource."** The CORS middleware sets the right headers on the Hono context, but both streaming endpoints returned a raw `new Response(stream, {...})` that bypassed the Hono response builder. Headers set via `c.header()` never reached the wire. The preflight OPTIONS succeeded (because that branch uses `c.body()`), but the actual streaming response from the bridge dropped the CORS headers entirely, and Chrome refused to read the body.

  Detective work was the catch: dev tools showed `POST /v1/messages net::ERR_FAILED 200 (OK)` — server returned 200 but Chrome blocked it. Status 200 with a CORS error always means the preflight passed but the actual response is missing headers.

  Fix introduces `streamingResponseCorsHeaders(origin)` in `cors.ts` that returns Access-Control-Allow-Origin + Vary + Allow-Credentials for allowlisted origins, empty object otherwise. Both streaming endpoints spread it into their Response init. Tests added for the helper.

## 0.1.0-beta.3

### Fixed

- **Chat from prop.seanoneill.com to the local bridge silently failed in Chrome 130+ with `TypeError: Failed to fetch`.** Chrome enforces Private Network Access (PNA) on requests from public-origin pages to private network addresses (127.0.0.1). The bridge's CORS preflight (`OPTIONS /v1/messages`) now sends `Access-Control-Allow-Private-Network: true` to opt in, unblocking POST `/v1/messages` from the browser. Without this header, fresh preflights (no cached entry) fail at the browser layer with no console signal beyond the generic TypeError. Cached preflights from earlier sessions (24h `Max-Age`) would continue to work, which masked the bug during local testing where the bridge always bound the same port across reconnects. The fix is unconditional — Safari and Firefox currently ignore the header, so there is no compatibility downside.

  Symptom catch: when the browser's bridge port-walk shows orphan bridges responding (401 token mismatch) but the live bridge returning `Failed to fetch`, that delta is PNA. The orphans worked off cached preflight; the new bridge didn't have one. Issue: https://github.com/seanomich/proposition-app discovered during v1.4.0 user testing 2026-06-02.

## 0.1.0-beta.2

### Fixed

- `dist/index.js` now has the executable bit set (was `-rw-r--r--` in beta.1, causing `npx @seanpropapp/cli` to fail with `command not found`). Build script appends `chmod +x dist/index.js` after `tsc`.
- `src/version.ts` constant bumped to match `package.json`.

## 0.1.0-beta.1

First public-feedback build. Everything below shipped in the Lane C-Polish pass on top of the Lane C-Core foundation.

### Added

- `mcp` command: stdio MCP server mirroring the existing `@seanpropapp/mcp` surface. One `run_module` tool + one prompt per methodology module. Routes assemble calls to `/api/mcp/assemble-prompt` with the bearer token.
- `doctor` command: sectioned self-diagnostic. Detects providers, probes ports 17492-17500, reports token PRESENCE (never the value), pings the bridge `/v1/handshake`, and emits a JSON envelope when `--json` is set.
- `autostart install|uninstall` command: macOS LaunchAgent, Linux systemd `--user` unit, Windows schtasks instructions. Per-OS guides in `docs/`.
- `telemetry enable|disable|status` command and the opt-in TX7 events (`cli_connect_start`, `cli_pair_complete`, `cli_first_analysis_complete`). Default is OFF. Network failures are swallowed silently.
- `--no-telemetry` global flag.
- SIGHUP handler on the foreground bridge: reloads the pair token from config without restarting the listener so `pair` can rotate without downtime.
- Post-spawn health check on `spawnBackgroundBridge`: polls `/v1/handshake` for up to 3s and throws with a clear error if the bridge never becomes reachable.
- GitHub Actions workflows: CI (lint + test + build + audit on push/PR, matrix on node 20 + 22) and Publish (`npm publish --provenance --access public` on tag push). All actions SHA-pinned per D9.
- `SECURITY.md`, `TELEMETRY.md`, `CONTRIBUTING.md` and a polished README with accurate trust signals.

### Changed

- Bumped vitest from ^2.0.0 to ^4.0.0; npm audit now reports 0 high/critical advisories.
- `makeAuthMiddleware` and `startServer` accept either a token string or a getter function; the getter form is what enables SIGHUP rotation.
- `package.json` adds `publishConfig.access=public` and `publishConfig.provenance=true`.

### Caveats / known issues

- Windows auto-start install is not fully automated; the command prints the exact `schtasks` line the user must run. Full XML import is a v1.4.1 follow-up.
- The MCP server is a feature-parity stub; full migration of the `@seanpropapp/mcp` package (streaming, multi-region routing, local caching) is the v1.4.0 deliverable tracked in proposition-app#341.
- Telemetry events post to `/api/telemetry` but the workspace-side TTHW dashboard (TX8) ships with v1.4.0 of the proposition-app workspace.

## 0.1.0-alpha.1

Lane C-Core scaffold. Internal-only build.

### Added

- Bridge HTTP server (Hono + @hono/node-server), Anthropic + OpenAI compat endpoints.
- Claude CLI + Codex CLI providers.
- `connect`, `bridge`, `pair` commands.
- Token-bound CORS + Bearer auth.
- Port fallback 17492-17500.
- README + LICENSE.
