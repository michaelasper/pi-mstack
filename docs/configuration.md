# Configuration reference

The extension owns `pstack/models.json` inside Pi's agent directory. `PI_CODING_AGENT_DIR` changes that directory. This file does not configure provider credentials or Pi's model catalogue.

## Shape

The version is the literal string `pi-mstack/1`. Optional `potetoModeDefault` is a boolean, defaulting to `false` when omitted. `roles` maps labels from [the role registry](../port/roles.json) to scalar selectors or ordered nonempty panels. Unknown labels, invalid versions, and wrong scalar or panel shapes reject the file.

The registry retains 17 native identities. Upstream pstack 0.15.51 declares nine of them. The other eight remain valid so saved settings keep loading. `how explorer` and `how explainer` still drive `pstack.ground`. Retention does not mean an upstream skill still uses a retired role.

This is an illustrative configuration, not a claim that these provider models are available.

```json
{
  "version": "pi-mstack/1",
  "potetoModeDefault": true,
  "roles": {
    "how explorer": "provider/owner/model:high",
    "arena runners": ["inherit-parent", "inherit-parent"]
  }
}
```

A selector is `provider/full-model-id` with an optional supported thinking suffix. Provider names and model IDs can contain slashes and colons, including URL-shaped provider names. Resolution compares the exact combined `provider/model` string against the authenticated registry, without guessing the provider boundary. If multiple registry entries share that combined string, the role is blocked as ambiguous. Only a recognized final thinking suffix is stripped. For a literal model ID ending in `:high`, use an additional explicit suffix such as `provider/model:high:off`. `auto` and `inherit-parent` both mean the current parent. The injected role table resolves either to an exact effective selector for each run. The workflow passes that explicit selector to native delegation so an agent override cannot replace inheritance accidentally.

Missing scalar roles inherit the parent. Missing panel roles use two ordered parent samples. Repeated entries remain repeated samples. They do not establish cross-family diversity.

## Validation and availability

The file parser preserves an unavailable explicit selector. The role table marks it blocked if it cannot resolve against authenticated available models or requests unsupported thinking. It never translates Cursor slugs or chooses a near match.

The interactive picker uses the session's scoped models when that list is nonempty. Otherwise it uses authenticated available models. A persisted choice outside the picker scope remains in the file and receives a diagnostic. Picker scope is not child-launch permission.

Native policy remains separate. Doctor reports public merged settings as observations, not effective enforcement. Native policy can replace whole project objects rather than recursively merge them. Observed thinking-ceiling conflicts are therefore potential conflicts. Effective precedence and scope matching remain unverified here, not reimplemented. Native preflight can reject a registry-valid selector. A rejection blocks the step without a retry that omits or substitutes its model.

## Setup transaction

`/setup-pstack` edits an in-memory draft and confirms the complete effective role table before saving. Panels use an ordered JSON array of offered selectors. Cancellation, invalid input, or declining confirmation leaves the file unchanged. A changed file detected before publication rejects a stale write.

Saving uses a same-directory temporary file and atomic rename with mode `0600`. The configuration directory uses mode `0700` when newly created. These checks prevent accidental clobbering, not coordinated writes by malicious local processes.

An incompatible preexisting file, including an empty or whitespace-only file, is never overwritten automatically. A missing file alone receives defaults. An existing configuration lock refuses writes with recovery instructions. Confirm no setup writer is running before manually removing a stale lock. Headless setup reports the location and current state without choosing or saving models. RPC supports the host's select, input, and confirm dialog protocol.

## Legacy role import

`/setup-pstack import <path>` imports a legacy role-line layout, not arbitrary Markdown or unmodified Cursor model slugs. Only exact `provider/model[:thinking]`, `auto`, and `inherit-parent` values are accepted. Historical slugs and space-separated thinking require manual rewriting. Labels absent from the native role registry reject the file. Retained upstream-retired labels remain valid. Budget comments are ignored, not converted to thinking levels.

The path remainder is one literal path, including spaces. Matching single or double outer quotes are optional. Empty paths, embedded delimiter quotes, unmatched quotes, trailing text after quoted paths, NUL, and newlines are rejected. Unquoted paths cannot contain quotes. Relative paths resolve against the session working directory. Only `~` and `~/` expand, including inside quotes. There is no shell evaluation, environment interpolation, globbing, or `~otheruser` expansion.

The source must be a regular UTF-8 file of at most 1 MiB. Invalid UTF-8 is fatal. The parser accepts one leading BOM, LF or CRLF, blank lines, hash comment lines, and optional opaque frontmatter bounded by exact `---` lines at the start. Standalone CR, misplaced or unclosed frontmatter, fences, bullets, duplicate labels, and empty or comment-only files are rejected. Errors identify the source line and role where known. No valid subset is imported after an error.

Assignments split at the first colon. Commas in role labels remain part of the label. Panel values split on commas and retain order, duplicates, and one-seat arrays. Scalars remain strings. Panel model IDs containing commas are not representable. Inline hash characters are literal, not comments.

The confirmation shows the resolved source, destination, configured assignment changes, preserved default-mode value, exact roles JSON, and full effective role table. The summary lists added, changed, and removed assignments in registry order, with exact JSON values and an unchanged count. It compares configured assignments, not effective models, and preserves panel order and duplicates. Import replaces every configured role assignment. Roles absent from the source inherit the parent. `potetoModeDefault` remains unchanged, including its absence. The source is never written or reread after preview.

Import refreshes the local registry without network discovery before preview and after confirmation. Any registry refresh failure or registry error, including errors from unrelated providers, blocks import before writing. Every effective role must resolve uniquely to an authenticated model with supported thinking. Outside-picker choices retain their annotation. Changed or invalid effective previews abort with a retry message. Resource ownership and destination bytes are checked again before saving. Cancellation, validation failure, lock conflicts, and competing writes leave the destination untouched by the importer. Import requires confirmation UI and never writes in print or JSON mode. Native preflight remains authoritative.

## Commands and mode

Multiline short prompts and saved defaults require version 0.2.0 or later. The accidental `potete-mode` alias is removed in 0.3.0.

| Route | Effect |
| --- | --- |
| `/poteto-mode` | Enables branch-local mode without inference. |
| `/poteto-mode off` | Disables mode without inference. |
| `/skill:poteto-mode` | Enables mode without inference. |
| `/skill:poteto-mode off` | Disables mode without consuming another package's conflicting skill. |
| `/skill:poteto-mode <task>` | Enables mode and uses native skill expansion for the task. |
| `/poteto-mode <task>` | Enables mode and runs the task through native skill expansion. Spaces, tabs, LF, and CRLF can separate the name and task. |
| `/pstack default on` / `/pstack default off` | Saves the default for branches without an explicit on/off choice; preserves role settings. |
| `/pstack default` | Reports the saved default without changing it. |
| `/setup-pstack` | Opens transactional setup, or reports instructions headlessly. |
| `/setup-pstack import <path>` | Previews and replaces roles from a strict legacy layout. |
| `/pstack loops` | Lists outstanding loop and monitor observations on the current branch without inference. |
| `/pstack doctor` | Reports mode, roles, role launch usage, collisions, observable dependency tools, and packaged agent tool checks. |
| `/pstack roles --usage` | Reports matched, mismatched, and unknown launches on the current branch without inference. |
| `/pstack insights [--days N] [--samples] [--suggest]` | Writes a private [local usage and friction report](reference/insights.md). Only confirmed suggestions send aggregate numbers to a model. |

Mode requests and default-setting writes while the agent is busy are refused. No mode entry or default change is persisted and no task is queued. Retry after settlement. Short and native skill routes accept same-line and multiline tasks; the input hook normalizes them before native skill expansion, without forwarding another user message. Extension-origin messages are left untouched and do not activate persistent mode, even when an extension opts into skill expansion.

The extension commands are `setup-pstack`, `pstack`, and `goal`. Mode routes use the input hook, with packaged prompt resources for command completion. Disabling prompt templates hides those completion entries but does not disable the input hook. The diagnostic command also accepts bare `/pstack`. Other skill names use `/skill:name`.

Mode entries use custom type `pi-mstack/mode` with version `1`. The latest explicit mode entry among active-branch ancestors determines the current state; otherwise the saved default applies. Even an explicit off while already off is recorded, so enabling the default later cannot undo it. Default changes affect new sessions and existing branches without explicit entries. Invalid configuration never enables the default or gets overwritten by the toggle. The extension sets separate system-prompt sections for mode and role data. It does not replace the host prompt, launch children, or intercept unrelated delegation.

Doctor reports tool presence or inactivity from public metadata, and checks packaged agent tool and extension path declarations from `package.json` `pi.subagents.agents` against the current parent registry snapshot. It does not inspect user or project agent overrides, execute child extensions, or prove future child readiness. Dependency versions and resolved agent provenance remain unverified where that metadata is unavailable. Native agent overrides are operator choices. A workflow must inspect `subagent_agents` metadata before claiming the bundled definition's restrictions.

## Loop hygiene

Run `/pstack loops` to see the most recent 20 outstanding controllers observed on this session branch. Each row shows its ID, prompt or monitor description, observed wakes, and last reported state. Idle loops also show their completion criteria and unchanged update count. For monitors, successful `MonitorUpdate` calls also show completed units and a positive total when provided. Monitor commands and output are not copied into the view.

This is a transcript view, not a live inventory or proof of ownership. It pairs top-level `LoopCreate` and `MonitorCreate` calls with successful pi-loop result cards and follows updates, pauses, stops, and visible wakes. It can include inherited history and stale IDs. It misses nested calls, menu actions, and unrecorded completions. Workflows and orchestrations have separate native controls. Use `LoopList` and `MonitorList` for current status.

In Poteto Mode, start a dynamic loop with `triggerType: "idle"` and `trigger: "idle"`. The first continuing `LoopUpdate` needs nonblank `doneCriteria`. If blocked, retry with the overall stop condition. A pause or completion is never blocked for missing criteria. Scheduled loops cannot accept this field.

After three consecutive continuing updates with no change in state or metrics, the default is to warn, not stop. Omitted fields keep their prior values. A changed goal or completion criterion also resets the count. For a hard limit, start Pi with `--pstack-loop-stall-limit=3` (1–100). This authorizes replacing the threshold update with a native pause instead of scheduling another wake. Review the loop in `/loop` before resuming. Use warnings only for intentionally quiet waits.

The guard applies only to direct tool calls for idle loops created under Poteto Mode in the current runtime with the packaged pi-loop tools. It does not take over existing loops on reload, fork, or tree navigation. Turning mode off disarms it. Neither `/goal --clear` nor `/poteto-mode off` cancels anything. Both show a cleanup reminder when there are outstanding observations. Verify IDs first, then use `/loop` → **View loops** to pause or delete a loop, or `MonitorStop` to stop a running monitor.

## Role launch usage

When delegating for a role, put `pstack-role: <exact role name>` on its own line in the native `task` kickoff. Keep any required `worker.md` first line. Untagged launches can still be attributed by an unambiguous bundled playbook or skill path, or by the dedicated `pstack-explorer` and `pstack-explainer` agent names. Shared agent names and ordinary task prose do not determine a role.

Pass the exact effective selector, including the listed thinking suffix. For `inherit-parent` and `auto`, pass the resolved parent selector, not the alias or an omitted `model`. A panel launch can match any available seat; append `#N` to check a particular seat in configured order, for example `pstack-role: arena runners#2`. An invalid tag is reported as unknown. Roles with invalid configuration or no available applicable seat are also unknown, not mismatches.

Checks are observational. For a mismatch, Pi appends a one-line result notice and saves a `pi-mstack/role-launch` custom entry. All observations, including matched and unknown, are saved under `pi-mstack/role-usage` in the native `subagent` or `subagent_workflow` result details. Counts follow the current branch, using selectors resolved at launch time rather than rechecking old results. Management and validation-only calls are excluded. Workflow child observations are included when the launch hook runs before the parent tool result; detached children starting after that result and launches without those tool hooks are not included. A match does not imply native preflight, launch success, or completion.

After manual or automatic compaction, the extension inserts the current role table after the compaction summary in the provider request. It does not save the restatement in the session transcript.

## Optional plan and compaction flags

Two native extension flags are off by default and are read at session start. They are not part of `pstack/models.json` or `pstack/environment.json`, and they do not require Poteto Mode.

| Flag | Effect |
| --- | --- |
| `--pstack-plan` | Registers the `pstack_plan` tool and injects the saved branch plan into each provider request. |
| `--pstack-idle-compact` | Compacts once at 80 percent context usage when the agent settles idle, and rearms at or below 70 percent. |

See [saved plans and idle compaction](reference/plans.md) for the data shape, revision and stale-write rules, branch and fork behavior, privacy limits, and the native abort caveat. `/pstack doctor` reports both flags passively; it never compacts or repairs state.

## Structured questions

`--pstack-ask` is an off-by-default boolean flag read at session start. It registers the `pstack_ask` tool ("Ask operator"), which shows 1 to 8 questions one at a time as Pi dialogs. Each question has an `id`, `question` text, up to 12 `options`, an optional zero-based `recommended` index (marked in the label), `allow_custom` (default true, adds "Type my own answer"), and `allow_multiple` (default false, repeats the choice until "Done" with no duplicates). An empty `options` list asks for free text.

Questions, IDs and option labels must be single-line and free of control characters. IDs and labels must also be trimmed. The result is one `id: answer` line per question. Submitting blank custom text returns to the choices; cancelling the input ends the questionnaire. If the operator cancels or the run aborts, the result lists the answers so far and says the rest were cancelled. Invalid input (duplicate ids, `recommended` out of range) is refused before any dialog. Without an interactive UI the tool returns an error that tells the model to ask a plain numbered question.

Upstream pstack skills call `AskQuestion`. To route it to this tool, add the mapping below to `pstack/environment.json` (see [Harness mappings](reference/environment.md)). Without the mapping, or without the flag, the skills ask a plain question. `/pstack doctor` reports the flag.

```json
{ "version": "pi-mstack/environment/1", "mappings": { "question": { "tool": "pstack_ask" } } }
```

## Sleep-poll guard

`--pstack-no-sleep-poll` is a parent-only string flag read at session start (`off`, `warn`, or `block`; default `off`). It is independent of Poteto Mode, is not stored in `pstack/models.json` or `pstack/environment.json`, and is refused by child subagent runtimes (`PI_SUBAGENT_CHILD=1`). Invalid values disable enforcement and emit a startup diagnostic without echoing the supplied string.

- **Activation and passive availability:** Enforcement runs only when `MonitorCreate` is registered, not hidden, and currently in the active tool set. Disabling or deactivating monitors turns effective enforcement off without clearing the session counter; reactivating monitors resumes it.
- **Bounded heuristic:** Model-issued `bash` calls up to 64 KiB UTF-8 are scanned with a quote- and heredoc-aware shell tokenizer (`<<`, `<<-`, `<<<`, balanced quotes, arithmetic `((...))`, single-layer `bash|sh -c` wrappers). Matches cover literal `sleep` delays of at least 3 seconds (including multi-argument durations) immediately followed across `;`, newline, or `&&` by a curated read-only status probe (`gh pr checks`, `gh pr view`, `gh run view`, `gh run list`, `gh pr status`, `kubectl get`, `kubectl rollout status`, `curl`, `ps`, `pgrep`), as well as `while`, `until`, or `for` loops whose bodies sleep at least 1 second or a variable duration. Isolated fixed delays, sub-second sleeps, heredoc bodies, quoted examples, pipes/`||`, and malformed/oversized inputs fail open without interception. `user_bash` (`!` commands) and internal monitor shells are never intercepted.
- **Modes and escape hatch:** In `warn` mode, `bash` executes and a single `[pi-mstack]` note recommending `MonitorCreate` (`onDone`, `"timeout": 0`) is appended to `tool_result` while preserving `isError`, `details`, images, and `structuredContent`. In `block` mode, `tool_call` rejects execution before running with the same guidance (without echoing original command arguments or secrets). An exact trailing shell comment `# pstack:allow-sleep` on the final non-newline token exempts real fixed delays; quoted, escaped, heredoc-contained, earlier-line, or extended comments do not exempt.
- **Counter lifetime and doctor:** Intercepted warnings and rejections are counted per parent session in memory (reset on `session_start` and `session_shutdown`, retained across turns, compaction, and tree navigation, and never persisted to session history). `/pstack doctor` appends `Sleep-poll guard: requested <mode>; effective <mode>; monitors present|inactive|absent; intercepted <N> this session.` passively.

## Goals and environment

The separate [goals, naming and context reference](reference/environment.md) defines `/goal` and `pstack/environment.json`. The role-model schema above is unchanged.
