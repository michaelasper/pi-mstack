# Changelog

Versions use [Semantic Versioning](https://semver.org/). A heading records prepared release contents, not proof that the version has been published. Git tags and npm registry metadata identify published releases.

## [Unreleased]

## [2.2.1] - 2027-01-01

### Fixed

- `/skill:agentize-codebase` now turns recurring failures into rules that hold across implementations. It separates trial results from cleanup and checks whether each input affects the outcome.
- The skill now distinguishes planned checks from rules that CI enforces. It asks agents to verify actual coverage and test how independent changes work together (#78).

## [2.2.0] - 2027-01-01

### Added

- Use `/skill:agentize-codebase audit` to trial strict language-specific checks without changing the project, or `enforce` to install tested checks, document rules and refactor.
- Compare a local Cursor Plugins commit with the pinned pstack tree using `npm run upstream:status`. Unrelated changes no longer require preparing a proposal to check for updates.

### Changed

- Test against Pi SDK 1.12.0 while retaining the Pi 1.11.0 minimum (#75, #76).

### Fixed

- Verify importer recovery backups before replacement.
- Validate context read effects and pin source snapshots.
- Keep helper audits read-only and escape spreadsheet cells.
- Update the repository’s locked Pi tooling dependencies to use patched glob matching packages.

## [2.1.1] - 2026-12-24

### Fixed

- Show numeric progress in `/pstack loops` when a monitor reports completed units. Partial updates preserve previously reported totals and messages.
- Adapt statechart property tests to fast-check 5.0.1, which no longer exports a default module (#70).

### Changed

- Stop scanning branch history at the latest valid Poteto Mode choice and skip reading the saved default when that choice is explicit.
- Refresh the pinned GitHub Actions and release with npm 12.2.3. The statechart jobs now focus on installed statechart and Lean checks instead of repeating the full CI suite.
- Refresh the upstream pin to `3f7f415` (pstack 0.15.51, unchanged source), test against pi-loop 0.8.9, and refresh compatible lockfile dependencies.

## [2.1.0] - 2026-12-23

### Added

- `/pstack loops` shows branch-observed loops and monitors. New Poteto Mode idle loops require completion criteria to continue and warn after three unchanged updates. `--pstack-loop-stall-limit=N` opts into a native pause instead. Clearing a goal or disabling mode offers manual cleanup guidance (#53).

### Fixed

- Release verification waits longer for a new version to appear on npm. Only registry reads are retried, never publication.

## [2.0.0] - 2026-12-23

### Migration

- Upgrade Pi to 1.11.0 or later and install `npm:pi-subagents@0.91.0` and `npm:@trevonistrevon/pi-loop@0.8.8`. Node.js 22.19.0 remains the minimum.
- Update prompts and tool permissions for the split subagent tools. Use `subagent` for launches, `subagent_agents` for discovery, `subagent_status` for run status and `subagent_workflow` for scripts or named resources such as `pstack.ground`. Remove `subagents_enable` and move launch `timeoutMs` to the top level. No saved settings migration is required for pi-mstack.

### Added

- Update upstream pstack to 0.15.51, adding `/skill:no-prose`, stronger eval controls, and revised statechart guidance.
- Opt-in `--pstack-ask` flag registers a `pstack_ask` tool that asks the operator up to 8 structured questions with recommended, custom, and multiple-choice answers. Set `"mappings": { "question": { "tool": "pstack_ask" } }` in `pstack/environment.json` to route upstream `AskQuestion` steps to it. `/pstack doctor` now lists `pstack-ask` in its feature flags.

### Fixed

- Restore the packed foreground child test for selected built-in stdio MCP tools. Role usage and insights now recognize split workflow calls without double-counting batch launches.
- Stop asking additional questions after an interrupted dialog. Reject ambiguous question labels before showing a dialog.
- Retry registry verification on transient publication delays without retrying publication.
- Update Acorn to 8.19.2, TypeBox to 1.4.12 and the TypeScript guardrail parser to 7.1.2.
- `pstack_context` now sends its parameters as one object schema. Pi's Anthropic adapter keeps only top-level schema properties, so models saw an empty schema and had to guess `source` and `query`. Mixed or partial requests are still refused before any dispatch.

## [1.0.0] - 2026-12-14

### Fixed

- `/pstack insights` skips duplicate transcripts in `subagent-artifacts/` and recognizes legacy `pstack-poteto-mode` entries. A path in a prompt does not enable mode.
- Skill, playbook, and worker read counts now include literal `cat` and read-only `sed` file arguments in successful Bash calls.
- Workflow selector checks use recorded child launches without counting duplicate notices. When records are missing, the report labels requests inferred from literal inline scripts. It never runs the scripts.
- Sleep counts exclude standalone waits under 30 seconds. Sleeps inside loops still count. The live sleep guard is unchanged.
- `/pstack insights` reports missing messages and invalid Bash commands and continues to process later entries.

No configuration or session migration is required. Rerun `/pstack insights` to generate a report with the revised counts.

## [0.6.0] - 2026-12-14

### Added

- Explicit, branch-persistent Poteto Mode playbook selection via `pstack_playbook`, validated against `generated/index.json` and `generated/index.sha256`, injected across compaction and forks, and reported in `/pstack doctor` and the mode status line (#57).
- Generation-time embedding of `generated/skills/poteto-mode/worker.md` into all six packaged Pi agents with hash-checked drift validation, removing the read-first `worker.md` turn for verified packaged agents (#58).
- Passive role-table launch observation (`pstack-role: <role>[#N]` tags and strictly structural inference), mismatch notices and custom entries, `/pstack roles --usage`, and transient post-compaction role-table restatement (#59).
- `/pstack insights [--days N] [--samples] [--suggest]` for local, read-only Pi session tree and nested child friction/usage reporting with zero model calls by default and pre-confirmed numeric-only suggestion egress (#60).
- Opt-in `--pstack-no-sleep-poll <warn|block>` guard steering shell sleep-polling loops and probes to `MonitorCreate` when monitor tools are active, with `# pstack:allow-sleep` escape hatch and passive `/pstack doctor` status (#56).
- Passive packaged-agent tool and explicit `subagentOnlyExtensions` path checks in `/pstack doctor`, plus file-backed kickoff, `cwd`, and top-level `subagent` option guidance in the Pi adapter (#61).

### Changed

- Update Pi SDK and minimum host to 1.10.0 (`@earendil-works/pi-coding-agent`, `@earendil-works/pi-ai`, `@earendil-works/pi-agent-core`), `@trevonistrevon/pi-loop` to 0.8.6, `typebox` to 1.4.9, `@types/node` to 26.6.12, and `fast-check` to 4.11.0 (#55).
- Emit bounded `label` values on `pstack.ground` workflow children for `pi-subagents` 0.90.0 Fleet/session naming, surface `WorkflowCreate` and `OrchestrationCreate` in `/pstack doctor`, and include packaged adapter and skills paths in the mode prompt and diagnostics (#55).
- Raise the offline statechart CI job timeout from 10 to 20 minutes to match the main CI workflow on macOS runners.

### Migration

- Upgrade Pi to 1.10.0 or later and update `@trevonistrevon/pi-loop` to 0.8.6 alongside `pi-subagents` 0.90.0.
- Selected built-in MCP tools in `pi-subagents` 0.90.0 child sessions remain skipped on Pi 1.10.0 until `pi-subagents` migrates child MCP readiness from `codemode.reachesTools` to `pi.getPendingNamespaces()`.

## [0.5.0] - 2026-11-29

### Added

- Deterministic maintenance guardrails for module boundaries, active dependency guidance, and verification-map paths, with negative fixtures that prove violations fail.
- An explicit upstream/native role partition that preserves all 17 saved role identities and rejects malformed or unaccounted upstream declarations.
- Bounded model-based tests for idle-compaction admission, callback ownership, and terminal closure.

### Fixed

- Bind idle-compaction completion callbacks to their own attempt so a stale callback cannot complete a later attempt.
- Run release CLI validation through symlinked entry points instead of silently returning success.

### Changed

- Update the Pi SDK and minimum host to 1.7.0, pi-subagents to 0.90.0, pi-loop to 0.8.2, and typebox to 1.4.7. Declare the host-provided pi-agent-core peer.
- Add the upstream-pinned fast-check 4.5.3 development dependency for the new offline Lean analysis tests.
- Update the pinned pstack source to 0.15.49, including `/reframe`, revised playbooks, and upstream Lean statechart resources. Pi-specific authority and verification gates remain in place.

### Migration

- Upgrade Pi to 1.7.0 or later. Reinstall the separately configured pi-subagents and pi-loop packages at the versions above. Exact package pins do not advance through `pi update --extensions`.
- Live Lean proof extraction and rendering require separate tooling and verification. Bundled source and recorded-output tests do not establish a tested local Lean installation.

## [0.4.0] - 2026-11-14

### Added

- `pstack-local-explorer` and `pstack-local-worker` packaged agents with ordinary local-tool defaults, fresh context, project instruction inheritance, and explicit native acceptance policies. Their defaults are not enforced grants.
- `--pstack-plan` registers a default-off `pstack_plan` tool for one validated, ordered plan per session branch, with an opaque compare-and-append revision, explicit absent, cleared, and unsupported states, and provider-visible restoration built per request.
- `--pstack-idle-compact` compacts once at 80 percent context usage when the agent settles idle, rearms at or below 70 percent, and disarms after a failure or ineffective summary.

### Changed

- Update the tested and installed `pi-subagents` dependency to 0.88.1. The Pi 1.5.0 development pin is unchanged.

### Limits

- Local agent tool defaults remain native operator-overridable. MCP grants, filesystem isolation, and network isolation are not enforced.
- Plan state persists with native session persistence, so a conversation-less session can remain memory-only. Compare-and-append is single-runtime and is not a cross-process transaction.
- Idle compaction is admitted by context usage, not cache age. It makes no cache-hit, cost, or latency promise, and native manual compaction still aborts internally.

## [0.3.0]

### Added

- `/goal` to inspect, set, and clear branch intent without starting model work.
- One-time session names from accepted task text or Jira identifiers, with manual names and clears preserved.
- Versioned environment configuration for local terminology, automatic memory context, and on-demand MCP retrieval.
- Explicit context-extension loading in bundled children, with native tools and MCP configuration retaining control of access.

### Changed

- Remove the accidental `/potete-mode` alias. Use `/poteto-mode` or `/skill:poteto-mode` instead.
- Resolve resource ownership through canonical paths on supported Pi hosts.

### Limits

- Fresh metadata-only goals follow native session persistence and remain memory-only until a conversation is saved.
- Custom environment files alone do not trigger Pi project trust. Native trusted status does not prove explicit human approval.
- Retrieval output limits do not redact native tool events, nested-call metadata, or provider records.

## [0.2.1]

### Changed

- Make npm the default installation path, with a refreshed README and separate Diátaxis tutorial, how-to, reference, and explanation navigation.
- Update the tested pi-subagents version to 0.87.0, TypeScript to 7.0.2, and Node.js types to 26.6.6. The minimum runtime remains Node.js 22.19.0.
- Update pinned checkout, setup-node, setup-java, and upload-artifact GitHub Actions.
- Require protected pull requests and CI for `main`, protect release tags from modification, and enable Dependabot security updates.

## [0.2.0]

### Added

- Same-line and multiline `/poteto-mode` tasks in TUI, RPC, print, and JSON modes, plus `/potete-mode` as an alias.
- `/pstack default on|off` to save Poteto Mode's default, with explicit branch choices taking precedence.

## [0.1.0]

### Added

- Reproducible port of pstack 0.15.36 with all 573 source records accounted for and 58 generated skill names.
- Branch-local Poteto Mode, exact model roles and panels, and native pi-loop/pi-subagents integration.
- Pi-native skill-authoring and privacy-bounded transcript workflows.
- Digest-bound upstream updates, schema-2 adaptation inventories, and explicit recovery operations.
- Diátaxis documentation and packaged CLI, PTY, SDK, RPC, and native contract tests.
- CI and manually dispatched, version-checked npm release preparation.

### Fixed

- Statechart execution inside npm installations and macOS symlink fixtures, with offline and live TLC verification.
- Bounded statechart replay test timeouts sized for hosted macOS runners.

- Exact custom-provider selectors, including slash-bearing and URL-shaped provider names.
- Busy-mode state handling, literal extension messages, empty configuration files, and colon-bearing model IDs.
- Maintenance argument validation, owned lock-write cleanup, and input-level drift diagnostics.
