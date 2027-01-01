# Verification reference

The contract suite uses a local scripted provider with no network implementation. CLI child environments replace the ambient environment and use isolated home, agent, session, and dependency-state directories. SDK tests use explicit local auth and model files. Native child tests explicitly load the scripted provider, bundled context and required native supervision extensions. Context integration tests also load a nonce tool and a local stdio MCP fixture.

These tests establish host API behaviour. They do not establish that arbitrary models obey every prose instruction.

## Reproduce the checks

```sh
npm ci --ignore-scripts
npm run check
npm run typecheck
npm test
```

The optional `MSTACK_GIT_TESTS=1 npm test` check also inventories the pinned commit from `.cache/cursor-plugins`. The default suite inventories a hermetic Git fixture with nested paths, spaces, Unicode, and executable modes, without fetching or requiring a cached upstream repository. `MSTACK_KEEP_TEST_ARTIFACTS=1 npm run test:native` retains native completion records, provider requests, the child output, and native run state at the directory printed by the test.

The suite requires Git, tar, Python 3, a POSIX terminal, and installed development dependencies. It uses standard `npm pack --ignore-scripts` without changing tarball contents.

`tests/local-agents-native.test.mjs` packs the package, installs the tarball with an explicit Pi and pi-ai version, and asserts the installed pi-subagents version. It covers packaged list and get provenance, the public preflight contract, exact provider tool declarations, a real explorer read with failed write, edit, and bash attempts, worker write, edit, and bash results, foreground and background dispatch, a file-backed workflow, valid, missing, and schema-bound acceptance reports, project, global, and skills context sentinels, explicit fork and fresh context (including embedded worker bytes in fork `messages`), operator widening, narrowing, inheritance and project precedence, rejected `options.tools`, an unrelated ambient extension, base-template grounding hashes with embedded worker bytes, and a conditional worker-probe plus `systemPrompt`-override negative control establishing zero `worker.md` reads when embedded rules reach the provider. The test does not establish filesystem isolation, MCP enforcement, or model prose compliance.

## Deterministic maintenance guardrails

`npm run guardrails` checks native source import boundaries, current installation versions, lockfile consistency, and test-file references in the evidence table below. It needs the pinned development dependencies and makes no network requests after installation. Findings name a path, rule, and corrective action. Negative fixtures run the real checker and CLI rather than checking a second implementation.

Runtime code under `extensions/` can import local code only from that directory. `tools/` stays within `tools/`. `scripts/` can import `scripts/` and `tools/`. Declared npm dependencies and Node builtins are separate from local imports. The syntax-tree check covers TypeScript, JavaScript, JSX, type imports, re-exports, and literal dynamic imports. Computed loading, symbolic source paths, and unresolved aliases require an explicit code change rather than a bypass. Tests and immutable upstream resources are outside this native source policy.

The version check covers current installation and compatibility guidance, including generated help and active patch replacement text. Historical changelogs, research, plans, and design records keep their recorded versions. The feature-map check establishes that referenced test files exist, not that coverage is complete or that tests ran.

`npm run check`, `prepack`, `release:check`, and `release:pack` run the guardrails. Source packing checks them even when npm lifecycle scripts are disabled. Standalone `node tools/upstream.mjs check` and `release:verify` do not require development dependencies. Archive verification also runs in a test without `node_modules`.

These are maintenance checks, not filesystem isolation or protection against deliberately indirect execution. Bounded compaction traces are model-based tests, not formal proofs of every host interleaving. See [why these guardrails exist](explanation/guardrails.md).

## CLI and SDK attribution

`node scripts/attribution.mjs --output attribution.json` records separate CLI and SDK identity observations. Without `--output`, the script prints JSON to stdout and writes no manifest file. Run it from the repository root.

The CLI path comes from `scripts/pi-cli.mjs`, including `MSTACK_PI_CLI`. Package metadata and sanitized `--version` output remain separate. SDK identity comes from module resolution, without importing the SDK. Missing identities appear as unavailable values, not fallback versions. The version probe uses a temporary home, a ten-second timeout, and a 4096-byte output limit.

If scratch cleanup fails, the script preserves the manifest and prints a fixed warning to stderr without error details or scratch paths. Temporary files may remain.

Git probes receive only `PATH` from the ambient environment, so ambient `GIT_*` overrides cannot redirect repository observations away from the working directory. The manifest includes repository, Node, and OS observations. It records only presence booleans for ambient `MSTACK_PI_CLI` and `PI_PACKAGE_DIR`, not an environment dump or credentials. Absolute paths can contain local usernames. Treat the manifest as local evidence and review it before sharing.

The test job generates one manifest before checks. CI is configured to upload it separately with `if: always()` and 14-day retention, even when later tests fail. Actual failure retention remains unproven until a real CI run demonstrates it. The manifest does not enter the release artifact.

These are identity observations before tests, not execution attestation, proof that tests ran, a compatibility claim, or a verdict.

## Evidence by contract

| Contract | Executable evidence |
| --- | --- |
| Loop hygiene | `tests/loops.test.mjs` covers branch reconstruction, controller scope and stall limits. `tests/loops-native.test.mjs` exercises a packed idle loop, missing criteria, a native pause, and inference-free manual cleanup reminders against pi-loop. It does not assert live branch ownership or automatic cancellation. |
| Operator questions | `tests/ask.test.mjs` and `tests/ask-native.test.mjs` check validation, cancellation, flag gating and packed RPC dialogs. |
| Pinned source | `tests/importer.test.mjs` checks 643 records, 60 top-level skills, five executable source files, hashes, and modes. |
| Repository guardrails | `tests/guardrails.test.mjs` injects forbidden imports, malformed source, stale guidance, lock drift, and missing verification targets into isolated fixtures. |
| Retained role identities | `tests/update.test.mjs` rejects malformed declarations, unknown or overlapping roles, and undeclared native metadata while preserving all 17 runtime identities. |
| Idle callback ownership | `tests/idle-compaction-model.test.mjs` compares generated action traces with an independent ledger. Old callbacks cannot complete new attempts. |
| Update review | `tests/update.test.mjs` stages Git additions, removals, content changes, and mode changes. Template-only edits invalidate the review digest. |
| Maintenance diagnostics | CLI tests reject malformed commands before filesystem changes. Acceptance tests report added, removed, and changed input paths and reject legacy or tampered inventories. |
| Recovery | Importer tests cover caught owner-write faults, replacement-lock preservation, retained proposals, lost-proposal recovery, live-lock exclusion, dead and foreign lock repair, two source-publication interruptions, generated backup recovery, metadata drift, and refusal to remove unowned files. |
| Rejection | Tests reject unsafe paths, arbitrary storage remaps, duplicate destinations, unsupported modes and schemas, missing mappings, stale roles, stale exact hashes, escaped template paths, and surviving model fallbacks. |
| Standard package | `tests/packed.test.mjs` unpacks the ordinary tarball and runs its shipped offline check. Export reconstructs all original source paths, hashes, and modes, including `.gitignore`. Names, visibility, MIT attribution, and dormant exclusions are checked. |
| Config and setup | `tests/runtime.test.mjs` and `tests/setup.test.mjs` exercise invalid config, full model IDs, ordered repeated panels, scope diagnostics, unsupported thinking, cancellation, declined confirmation, restrictive file mode, and stale-write refusal. The setup flow runs through actual RPC dialogs. |
| Mode and role prompts | Packed SDK and RPC tests capture provider-visible prompts with mode on and off, standalone skills, custom wakes, new and resumed sessions, forks, tree navigation, and reload. |
| Role launch usage | `tests/role-usage.test.mjs` checks exact selectors, inheritance, ordered seats, attribution, and branch counts. `tests/role-usage-native.test.mjs` checks real packed launches, notice and metadata persistence, diagnostics, workflow children, and manual and overflow compaction restatement. |
| Poteto Mode playbooks | `tests/playbook.test.mjs` checks catalog and file integrity, exact slug and title validation, and branch state, refusals, and reminder boundaries. `tests/playbook-native.test.mjs` checks provider-visible guidance on the tool continuation, passive doctor and status, persistence through real compaction and fork cuts, tree navigation, and suppression in off, restricted, collision, and child sessions. |
| Collision refusal | RPC exercises a competing extension command and a competing user skill. The foreign skill's `off` argument is not consumed, and no mode event is written. |
| Native dependencies | `tests/native.test.mjs` correlates an async child run ID with completion delivery and its bound output. A separate `monitor:done` custom wake must reach a later parent provider request. Captures assert role data and mode off on both native wakes. Enabled-mode custom wakes have separate SDK coverage, not enabled-mode native monitor/completion evidence. Cleanup checks require parent and child processes to exit. |
| Local session insights | `tests/insights-store.test.mjs` covers nested and forked transcripts, invalid records, bounded live reads, and containment. `tests/insights.test.mjs` checks branch-local metrics, privacy, and registry/network traps. `tests/insights-native.test.mjs` verifies real async child and monitor transcripts, native bash timeout, unchanged source hashes, and RPC suggestion consent and busy refusal. `tests/packed.test.mjs` checks headless output and child exclusion. |
| Native policy | Native tests observe rejected global scope, strict inheritance, per-agent scope, and thinking-ceiling requests. Explicit parent selection defeats a conflicting native agent model override. `tests/runtime-regressions.test.mjs` also observes trusted project policy replacement despite conflicting user settings. Doctor labels merged settings as observations. |
| Runtime regressions | Real packed RPC tests preserve literal extension messages, leave near-match commands untouched, and refuse busy mode/default changes without persistence or queuing. Empty files and colon-bearing model IDs have targeted regressions. Custom slash and URL provider IDs have real SDK prompt tests for explicit and inherited selections. Unit tests block ambiguous combined IDs without substitution. |
| Adapter prose | `tests/adapter.test.mjs` checks mandatory gate wording, standalone worker adapter path resolution, conditional versus fallback kickoffs across adapter, mode, and worker, canonical `Task` mapping guidance and JSON example, and exact replacement outcomes. These are prose regressions, not model-compliance evaluations. |
| Packaged agent tool checks | `tests/agent-tools.test.mjs` verifies frontmatter list parsing, `excludeTools` subtraction, manifest directory containment, `hidden` exposure, `contact_supervisor` exemption, missing packaged extension paths, and unavailable-inventory formatting. |
| Delegation preflight | `tests/delegation-native.test.mjs` exercises packed RPC `/pstack doctor` diagnostics (including fixture failures and cache-free updates), SDK `validateToolArguments` on the unchanged packed `Task` example, negative `options.async`/`options.output` placement rejections, multiline file-backed worker completion, and nonexistent or non-directory `cwd` rejections. |
| Embedded worker prompts | `tests/importer.test.mjs`, `tests/update.test.mjs`, `tests/packed.test.mjs`, `tests/local-agents-native.test.mjs`, and `tests/grounding-native.test.mjs` check deterministic byte-exact embedding of `worker.md` across all six packaged agents, matching `embeddedWorker` hashes in `generated/index.json`, drift failures in `generate({ check: true })` and `npm run check`, fail-closed target invariants, fresh and `context: "fork"` native delivery, and a conditional zero-read probe with a `systemPrompt`-override negative control. |
| Sleep-poll guard | `tests/sleep-poll.test.mjs` and `tests/sleep-poll-native.test.mjs` check the bounded quote/heredoc-aware detector, `# pstack:allow-sleep` exemption rules, `MonitorCreate` availability gating, fail-open error handling, `warn` and `block` RPC/SDK behavior with hermetic `sleep`/`gh` stubs, passive doctor reporting, and child flag refusal. |
| Statechart | `tests/statechart.test.mjs` runs the upstream offline CLI and recorded-output tests, then runs broken and fixed fixtures through a packed `node_modules` installation, directly and through symlinks in paths containing spaces. These default checks replay TLC output; they do not run Java. |

## Saved plans and idle compaction

`tests/plan.test.mjs` drives the real tool through a scripted extension surface and an in-memory `SessionManager`. It covers closed-shape and byte bounds, duplicate and invalid step data, ordered readback, replace, no-op write and clear, ordered tombstones, unsupported masking and replacement, same-token concurrent writes, lost-result reread and stale retry, sibling branches, cancellation, caught append failure, bounded tokens with long native IDs, navigation invalidation, and duplicate-free transient restoration for absent, present, cleared, and unsupported states. Exact 16 KiB snapshot and 18 KiB escaped-plan admission boundaries each have one-byte-over refusals before append. Responses and transient messages are measured against 20 KiB, including angle-heavy text and malformed latest entries with large unknown top-level and nested keys.

`tests/plan-native.test.mjs` packs the package and runs the tool through native RPC and SDK sessions with the local scripted provider. It records provider-visible tool declarations and messages, and asserts that the default-off flag exposes no tool, prompt section, or context message, and that restrictive startup selection and forced flag-off selection keep the tool unavailable. A real SDK deactivate/capture/reactivate/capture case checks current selection, fresh restoration, and latest-snapshot recovery. Native captures also check bounded unsupported restoration. Explicit Poteto Mode off still permits both features, doctor reports both flags without model requests or state mutation, and the child-runtime exclusion exposes neither feature. Same-token writes run through actual nested `ctx.executeTool()` dispatch. A separate model-issued batch asserts observable sequential start/end ordering and one committed snapshot, rather than relying on registration metadata alone. Enabled cases cover read, write, conflict, no-op, and clear with provider-visible state after the tool continuation, no persisted restoration entries, a fork cut that excludes a later plan, a clone that copies it with a fresh revision, native compaction followed by plan restoration, session-file persistence, reopening the file, a stale revision after reload and navigation, and target-only ancestry after navigation.

`tests/idle-compaction.test.mjs` drives the helper state machine directly. It covers the default-off switch, aborted, busy, pending, model-less, and unknown usage refusals, the trigger and rearm thresholds, single flight, completion and error callbacks, disarm after failure, reset on model or session change, shutdown with late callbacks, and a final admission recheck.

`tests/idle-compaction-native.test.mjs` packs the package and uses native RPC and SDK sessions. It asserts that no compaction happens while the flag is off, that one compaction runs at the threshold and the helper stays disarmed until usage drops to the rearm threshold, that native `session_before_compact` cancellation disarms without a second attempt, that both pre-dispatch and held provider-started aborted settlements admit nothing, that native retry backoff emits no settled event, summary request, or helper compaction before a successful low-usage retry settles, and that a held summary defers a queued prompt. The scripted provider records each finish. Successful compaction and held-summary cases assert no aborted provider operation and no fabricated continuation. The provider-started abort case records exactly one aborted provider finish and no summary or resumed request. The separate pre-dispatch abort makes no provider request, so its evidence is final aborted settlement, not summary suppression after provider work. These checks establish host behavior with a scripted provider. They do not establish cost savings, prompt-cache reuse, or how a real model writes a summary.

Retain the native records with:

```sh
MSTACK_KEEP_TEST_ARTIFACTS=1 node --test tests/plan-native.test.mjs tests/idle-compaction-native.test.mjs
```

## Role launch usage

The packed RPC tests use the configured Pi CLI and pi-subagents 0.91.0. They distinguish foreground launches and subprocess workflow children, verify that only mismatches write custom entries, and check that adding a notice preserves the native result and structured content. The diagnostics make no provider requests. Branch evidence includes a session reopen, fork cut, and tree navigation. The compaction tests inspect the provider request rather than treating a saved compaction entry as proof of restatement.

The default suite uses the repository's pinned Pi. To repeat the narrow compatibility check with an independently installed Pi 1.11.0 and pi-subagents 0.91.0, set `MSTACK_PI_CLI` to that install's absolute `dist/bundle/cli.js` and run `node --test tests/role-usage-native.test.mjs`. This is not a change to the supported package peer range.

## Grounding execution

`tests/grounding.test.mjs` exercises the exact gate source embedded in the workflow. It rejects missing native evidence, reused results, failed checks, mismatched saved references, unsupported policies, and invalid domain reports. It also checks UTF-8 limits and requested versus actual attribution.

`tests/grounding-native.test.mjs` packs the current package and installs it independently with the requested actual Pi version and pi-subagents 0.91.0. Each case records RPC events, provider captures (verifying fresh explorer and explainer system prompts embed exact `worker.md` bytes), native status, saved reports, and unchanged settings hashes. The suite covers a held two-explorer barrier, evidence-only, refusal, blocked and schema-invalid reports, missing and malformed acceptance reports, owner policies, explicit launch rejection, abort, and concurrent invocations. Owner verified policy retains its harmless native verification command but blocks unsupported synthesis. Synthetic citations do not claim source inspection.

Run the supported version with a fresh evidence destination.

```sh
MSTACK_GROUNDING_PI_VERSION=1.11.0 MSTACK_GROUNDING_EVIDENCE=/tmp/grounding-1.11.0 node --test tests/grounding-native.test.mjs
```

These checks require npm registry access to install dependencies. Both CLI and native child SDK roots point into each independent install. The default `npm test` run includes the 1.12.0 matrix. Evidence destinations must not already contain case directories. Prior diagnostic evidence is never overwritten.

## Statechart execution and live verification

The Node launcher loads `pi-loader.mjs` before the TypeScript entry point. Its type-stripping hook applies only to the bundled statechart directory, allowing execution inside `node_modules` without changing the handling of other packages. The worker inherits the loader. Source remains pinned; the launcher and symlink-fixture adaptations are hash-bound in `port/patches.json`.

The offline regression suite is included in `npm test`. Run it separately with:

```sh
node --test tests/statechart.test.mjs
```

`.github/workflows/statechart.yml` tests npm-layout execution on Linux and macOS, including the minimum supported Node 22.19.0. Its separate live job downloads Temurin 17.0.15+6 for Linux x64 directly from the GitHub release. It verifies the JDK archive against the [historical Dockerfile checksum](https://github.com/adoptium/containers/blob/30d5f31fe4d1360da008ef3205ec3d5bf7e5b53d/17/jdk/ubuntu/noble/Dockerfile) before extraction, without relying on the Adoptium API. It also verifies the TLC 1.7.4 jar’s SHA-256 before execution:

```text
936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88
```

Keep the upstream TLC 1.7.4 pin for pstack 0.15.51. TLC 1.8.0 passed the two installed MediaPlayer fixtures but failed the full corpus, including a PickWorker parser error and different TwoPhase step counts. Check the corpus before overriding the jar or changing the pin.

With `TLA2TOOLS` set to that verified jar's absolute path and `JAVA` set to the Java executable, reproduce the live checks with:

```sh
node --test generated/skills/statechart/scripts/test/corpus.test.ts generated/skills/statechart/scripts/test/tlc-out.test.ts
MSTACK_LIVE_TLC=1 node --test --test-name-pattern='live TLC' tests/statechart.test.mjs
```

The corpus tests compare real TLC results with retained reports and charts. The installed-package check requires the broken MediaPlayer model to exit 1 and the fixed model to exit 0. This establishes model-checking and packaging behavior, not equivalence between an arbitrary model and product code. Renderer validation remains separate.

### Lean analysis and recorded-output checks

The statechart CI matrix runs the packed statechart tests and the upstream Lean analysis and CLI replay suites. The matching CI jobs run the full contract suite and typecheck, so the statechart jobs do not repeat them. Exact adapters use namespace imports for fast-check 5 in the three property suites and align the generated scripts manifest with the root development pin. Reproduce them with:

```sh
node --test generated/skills/statechart/scripts/test/lean-attribute.test.ts generated/skills/statechart/scripts/test/lean-deps.test.ts generated/skills/statechart/scripts/test/lean-steps.test.ts generated/skills/statechart/scripts/test/lean-view.test.ts generated/skills/statechart/scripts/test/lean-cli.test.ts
```

`tests/statechart.test.mjs` additionally drives the actual packed launcher beneath `node_modules` with clean and incomplete recorded Lean proofs. It checks exit codes, facts, reports, and diagrams against the corpus. These checks do not run a Lean toolchain or render diagrams. Live Lean proof extraction and renderer integration remain unverified.

## Mode input routing

`tests/mode-input.test.mjs` verifies short and multiline requests (including a space before the newline), removal of the `potete-mode` alias, completion-resource discovery, saved defaults across new sessions and process restart, explicit-off precedence across resume and fork, invalid-config refusal, image attachment preservation, foreign prompt collisions, and completed output in print, JSON, RPC, and a real TUI under a PTY. Role settings survive default changes. Native input transformation keeps the original run's lifetime rather than creating an unawaited forwarded run.

The following older forwarding probe remains as a regression demonstrating why mode routes now use the input hook instead of an extension command. The prototype uses the pinned Pi entry points. Its command calls `sendUserMessage` with a native skill invocation and uses follow-up delivery when busy.

| Entry point | Forwarding command | Native `/skill:poteto-mode <task>` |
| --- | --- | --- |
| TUI under a PTY | Completed output observed. | Completed output observed. |
| RPC | Completed run observed. | Completed run observed. |
| Busy RPC follow-up | Prototype task reaches a later provider request. | Refused without a mode change or queued task. Idle retry completes. |
| Print | Provider request starts, but completed output is lost. | Completed output observed. |
| JSON | Provider request starts, but completed output is lost. | Completed output observed. |

Task-bearing short routes now bypass that prototype: the input hook transforms them to native `/skill:poteto-mode <task>` within the original prompt. Bare mode and off requests remain model-free. Busy activation, toggles, and default writes refuse explicitly. The prototype's void `sendUserMessage` return remains unsuitable as a lifetime guarantee.

## Adapter acceptance examples

These are reviewed instruction contracts with prose-only regression checks, not claims of a live-model evaluation. The governing text is in [the generated Pi adapter](../generated/docs/harness/pi.md), and contradictory Cursor fallback paragraphs have source-hash-bound replacements.

| Situation | Required disposition |
| --- | --- |
| Shipping has green CI but no independent real-product verification. | Block before arming or merging. CI is not the missing verdict. |
| A required UI verification has no control tool or demonstrated equivalent. | Block the dependent verification and shipment. Do not replace it with a placeholder. |
| An explicitly configured reviewer is unavailable. | Keep that reviewer and its dependent review blocked. Do not choose a nearby slug, family default, or omitted model. |
| Optional evidence is unavailable and no mandatory gate depends on it. | Label it missing. Do not invent coverage. Unrelated work can continue. |
| Two inherited panel entries resolve to the same model. | Preserve two samples without claiming cross-family review. Required diversity remains blocked. |

## Unverified areas

No renderer, Java, TLC, forge, paid-model, cloud-service, or external bot integration runs in the default suite. The separate live statechart job described below runs Java and TLC. Source hashes and lexical checks do not prove semantic equivalence for every workflow. The PTY test proves completed output, not human visual quality. Setup uses an exclusive models.json.lock, an optimistic stale-write check, and atomic rename. A pre-existing lock blocks setup rather than being silently removed.

Dependency tools can be present while native agent provenance or package versions remain unobservable to the extension. Doctor says unverified in those cases. The tests observe the pinned versions through the development installation and native package metadata, not by inferring versions from tool names.

The parent owns fresh independent implementation reviews and any final shipping decision. No publication, global package installation, remote PR, or commit is part of this verification.

## Skill authoring and session acquisition

Packed prose regressions scan active skill Markdown for surviving Cursor authoring dependencies and destinations. They check the self-contained authoring procedure, verification-skill paths, exact-path transcript scope, and cross-chat blocking rule. These checks catch known instruction defects. They do not establish that a model follows the procedure or discovers a skill from a natural-language prompt. Fresh model acceptance remains parent-owned.

The session acquisition command is verified against installed Pi 1.5.0 documentation and source. `docs/environment-variables.md` defines `PI_SESSION_FILE` for LLM-callable shell tools, not user-entered `!` commands. `docs/extensions.md` documents the opt-out and `sessionManager.getBranch()`. `dist/core/tools/bash.js` clears inherited session variables and injects the current session file only when a session context provides one. `docs/session-format.md` defines the header and branch entries. These paths are relative to `node_modules/@earendil-works/pi-coding-agent`.

The adapter test executes the documented `printf` and header-read commands through the installed Pi shell definition with a retained SessionManager. It also checks ephemeral sessions and disabled environment exposure. This proves that acquisition API contract, not arbitrary overridden or remote shell behavior. When the variable is absent, the workflow requires an exact authorized path and never scans private session directories. No `/session` path-discovery assumption is needed.

## Goals and context execution

`tests/goal-native.test.mjs` runs packed SDK goal ancestry, compaction, reload, idempotence, busy refusal, naming and authentication-rejection checks. RPC checks command provenance, suffixed collisions, foreign prompts and noncolliding skills. `tests/mode-input.test.mjs` includes real PTY goal, naming and removed-alias cases.

`tests/model-naming-native.test.mjs` runs the packed title tool through RPC. It covers title validation, duplicate calls, policy and rename races, cancellation, actual retry, navigation, compaction, resume, and forks. The scripted provider records actual declarations with Pi's `getCurrentTools(context.messages)` alongside raw request messages. Pi passes providers a `TranscriptContext`, whose tool declarations live in system messages rather than a `context.tools` property. These tests prove native behavior without paid inference, not model compliance. Ordinary post-tool continuation requests are counted separately from the absence of dedicated naming inference.

`tests/context-native.test.mjs` invokes a real local stdio MCP server and a custom tool inside native children. Nonces agree between server logs, tool results and provider requests. It checks relative extension loading, duplicate suppression, unchanged default allowlists, foreground and background context, and missing-provider, missing-tool, hidden-tool and declined-trust failures. It also distinguishes sanitized wrapper errors and bounded output from raw native events and `nestedCalls` metadata. The fixture contains a synthetic secret-like sentinel, not a credential.

Retain those records with:

```sh
MSTACK_KEEP_TEST_ARTIFACTS=1 node --test tests/context-native.test.mjs tests/goal-native.test.mjs tests/model-naming-native.test.mjs tests/mode-input.test.mjs
```

`tests/context.test.mjs` separately checks an uncooperative provider deadline and branch invalidation. `tests/environment.test.mjs` checks scoped merging, size bounds and file containment. These tests do not establish protection against hostile local processes with the same filesystem permissions.

The dependency tree pins SDK version 1.12.0. To rerun subprocess RPC, PTY and native-child checks against an already installed compatible host without changing dependencies, set `MSTACK_PI_CLI` to that host's absolute `dist/bundle/cli.js`. The helper also directs native children to that host package. SDK imports and TypeScript checks still use the pinned dependency tree.

```sh
MSTACK_PI_CLI=/absolute/path/to/pi-coding-agent/dist/bundle/cli.js MSTACK_KEEP_TEST_ARTIFACTS=1 node --test tests/context-native.test.mjs tests/mode-input.test.mjs
MSTACK_PI_CLI=/absolute/path/to/pi-coding-agent/dist/bundle/cli.js node --test --test-name-pattern='packed RPC' tests/goal-native.test.mjs
```
