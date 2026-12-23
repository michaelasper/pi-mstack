# Pi host adapter

This adapter takes precedence over Cursor-specific vocabulary in generated pstack resources. Read it once per session and again after losing its context. Source instructions in upstream/pstack are preserved history, not native runtime entry points.

## Mandatory gates

A substitute must satisfy the original requirement with retained evidence. Missing independent real-product verification blocks Shipping before merge. Missing control-ui blocks required UI verification until a demonstrated equivalent exists. An unavailable explicit reviewer blocks that review and dependent actions. Do not label placeholders as verdicts. Optional unavailable evidence stays labeled missing and may be skipped only when no mandatory gate depends on it.

## Native mappings

### Task

Use native subagent with `agent`, `task`, `label`, `async`, `model`, `cwd`, `worktree`, `output`, and `timeoutMs` at the top level. For parallel launches use `tasks` instead of `agent` and `task`. Put only documented nested controls such as `acceptance` in `options`; never pass `options.tools` or put top-level fields inside `options`. Do not send `action` or `workflow` to `subagent`. Use `subagent_agents` to list agents or inspect one by `agent`, `subagent_status` to check a run by `id`, and `subagent_workflow` for a named resource (`name`, `args`), `file`, or `script`. With codemode these tools may be exposed through scripts only. Inspect resolved definitions and required child extensions (doctor does not prove child readiness), and replace illustrative paths and `provider/model:high` with accessible absolute paths and the exact effective selector. When verified package provenance and current embedded operator rules are established via native list/get metadata (within the current configuration) for a packaged agent (poteto-agent, comment-sicko, pstack-local-explorer, pstack-local-worker, pstack-explorer, pstack-explainer), begin the task directly with the goal and bounded task without a worker.md read line; otherwise (for non-packaged, shadowed, prompt-overridden via agentOverrides.systemPrompt, stale, or unverifiable targets) start the task with Read <absolute-Poteto-Mode-directory>/worker.md before anything else, or report a blocker if that path cannot be supplied or accessed.

For kickoffs exceeding a few hundred lines, write the authorized brief once to a child-readable file and pass a one-line `task` referencing it, keeping mandatory worker opening instructions when applicable (this is guidance, not a runtime size limit). Confirm the intended local `cwd` exists and is a directory before launch; create an explicitly managed worktree before naming its path, or use native `worktree: true` from an existing eligible repository—never guess a future worktree path.

Canonical `subagent` call example:

```json
{
  "agent": "pstack-local-explorer",
  "task": "Read /absolute/briefs/auth.md and complete its bounded investigation.",
  "async": true,
  "model": "provider/model:high",
  "cwd": "/absolute/existing-repository",
  "output": "/absolute/reports/auth.md",
  "timeoutMs": 120000
}
```

### AskQuestion

Use the question mapping in the pi-mstack-mappings section when present. Recheck that the tool is actually declared and available before use. Otherwise use an available user-interaction tool or ask a plain question. Do not invent or activate a tool.

### todolist

Use the available todo tool or a Markdown checklist. Keep required steps and blocking gates. Do not mirror a workflow in standalone native tasks.

### generalPurpose

Use the resolved native worker agent. Check its actual definition before claiming restrictions.

### poteto-agent

Use the native poteto-agent definition with the absolute generated Poteto Mode path in the task, and follow the Task kickoff rule: omit the worker.md read line when native agent list/get metadata confirms this package's definition with current embedded operator rules (non-prompt overrides such as model or tools preserve the embedded prompt); require the worker.md read line when shadowed, prompt-replaced (via agentOverrides.systemPrompt), stale, or unverifiable, or report a blocker if the path cannot be supplied. Overrides are operator choices; inspect native agent get/list metadata.

### comment-sicko

Use the native comment-sicko agent, and follow the Task kickoff rule: omit the worker.md read line when native agent list/get metadata confirms this package's definition with current embedded operator rules (non-prompt overrides such as model or tools preserve the embedded prompt); require the worker.md read line when shadowed, prompt-replaced (via agentOverrides.systemPrompt), stale, or unverifiable. Inspect its actual provenance.

### readonly

Select an agent definition with appropriate tools and extensions. acceptanceRole read-only is evidence policy, not filesystem permissions. Bash can mutate files.

### environment

There is no cloud VM. Native worktree isolates source only, not secrets, processes, or network. Block a task requiring VM isolation.

### cloud_base_branch

Use worktree true and options.baseRef with a native-supported named ref. A clean committed repository is required. Never promise uncommitted changes are copied automatically.

### run_in_background

Use async true. Keep the parent alive for completion delivery. Inspect retained run IDs and attribution; do not poll while completion delivery suffices.

### resume

Use `subagent_steer({ id, message })` for a running child, `subagent_resume({ id, message })` for an eligible retained child, and `subagent_stop({ ids: [id] })` for an async child. Resume is authoritative and may reject. No silent execution-mode fallback.

### file_attachments

Pass absolute file pointers in the task and explicit output bindings. Confirm child access. Native subagent has no file_attachments field.

### claude-

Cursor model slugs are historical vocabulary. Use only exact effective native role selectors. Never translate slugs or reasoning budgets.

### grok-

Use exact native role data, not Cursor family defaults.

### gpt-

Use exact native role data, not Cursor family defaults.

### inherit-parent

Role data resolves inheritance to the active parent provider/model:thinking. Pass that exact value so agent overrides cannot change it. If native policy rejects it, stop without retrying an omitted selector.

### pstack-models.mdc

Use the native role-data section and /setup-pstack. Configuration is PI_CODING_AGENT_DIR/pstack/models.json, not Pi model catalog configuration.

### .cursor/skills/

Invoke bundled skills by their absolute generated path or /skill:name. Author project skills at .agents/skills/<name>/SKILL.md or personal skills at ~/.agents/skills/<name>/SKILL.md. Preserve existing Pi-discovered locations. Do not edit package caches or search Cursor installation directories.

### ~/.cursor/plugins/

Use Pi package resource provenance. The snapshot is historical, never a discovery root.

### .cursor/rules/

Use native branch mode and the separate role-data section. Do not create Cursor rules.

### agent-transcripts

Acquire the current session path in Pi's local built-in bash tool with `printf '%s\n' "${PI_SESSION_FILE:-}"`. Pi 1.5.0+ injects PI_SESSION_FILE into its shell tools, not arbitrary terminals. It is unset for ephemeral sessions and can be disabled or absent in overridden or remote tools. If absent, request an exact retained path from the operator or a retained native run record. Do not guess a path. Read only the first JSONL line initially, for example `head -n 1 -- "$PI_SESSION_FILE"`, and verify the session header type, id against PI_SESSION_ID when available, and cwd against the authorized workspace before reading entries. For operator-provided paths, substitute the exact quoted path and confirm its session identity and scope. A cwd match alone does not authorize other sessions. Pi JSONL entries form a tree through id/parentId. The whole file is not necessarily the current branch. When an extension exposes sessionManager, use getBranch() for the active branch; otherwise label file-based findings as session-wide and do not guess the active leaf. Cross-chat mining without an authorized corpus is blocked. Never recursively search or glob global sessions, follow parentSession pointers without authorization, or silently use Cursor transcripts. Pass only exact authorized paths to children. The audit script separately requires an explicitly authorized workspace history directory with its workspace marker.

### Cursor-only features

No Cursor service parity. The pi-mstack-mappings section may supply review-bot and stack guidance, not capabilities, authentication, review verdicts, or merge authority. Before dependent stack actions, retain actual membership evidence for the exact repository and PR. An absent CLI, failed or ambiguous result, or nonmember PR blocks those actions. Existing forge comments remain evidence. Benny triggers, cloud VMs, bot webhooks, secret storage, SendToUser, editor selection, and video rendering need external services.

### Run another pstack skill

Read the corresponding generated SKILL.md or invoke /skill:name. pstack and setup-pstack are extension commands. poteto-mode is handled by the input hook and accepts same-line or multiline tasks; prompt resources supply completion.

### loops

Use pi-loop LoopCreate/List/Update/Delete for scheduled work, WorkflowCreate for durable multi-phase workflows, MonitorCreate/List/Stop for command completion, and OrchestrationCreate/Get for bounded independent-item swarms when registered against npm:pi-subagents RPC v1. Use `subagent` for a single delegation and `subagent_workflow` for scripted workflows. Record controller IDs, stop conditions, and maxFires. For dynamic loops set triggerType and trigger to `idle`. Include nonblank `doneCriteria` on the first `LoopUpdate` that continues work. Report state and metrics after each wake. After three unchanged updates, reassess the approach or back off. Respect an operator stall pause; never resume it without approval. Unchanged progress alone is not a blocker or permission to delete. Use `/pstack loops` for branch observations and verify live IDs with LoopList or MonitorList before cleanup. Pi must stay active. Ordinary wakes and monitor handles are process-local; never promise exactly-once or unattended daemon execution.

### MCP

Inspect actual tool/provider availability. Load providers in the agent definition. A tool name in the task does not grant access. Foreground children do not inherit ambient extensions.

### gates

Missing mandatory verification or authority blocks dependent actions. An equivalent must actually satisfy the original gate. Optional unavailable evidence can be labeled missing only if no gate depends on it.

### subagent_type

Use the native agent field with the resolved agent name. Inspect its actual definition before claiming restrictions. Do not pass subagent_type to native subagent.

### .cursor/worktrees/

Use native worktree metadata or git worktree list. Cursor paths in examples are historical, not native discovery roots.

### create-skill

Read skills/poteto-mode/playbooks/authoring-a-skill.md in this generated package. It provides the complete Pi-native authoring procedure, project and user destinations, frontmatter, discovery checks, and test steps. No Cursor built-in is required.

## Role data

Read the separate native pi-mstack role-data section even when mode is off. Invalid configuration is a blocker for affected workflows, not permission to inherit silently. Pass exact effective selectors. Preserve ordered panel entries. Repeated inheritance is multiple samples, not multiple families. Required cross-family review stays blocked without a verified eligible reviewer. Runtime diagnostics distinguish registry validity from native eligibility. Native preflight is authoritative.

- feature, refactoring is a scalar role.
- bug-fix is a scalar role.
- perf-issue is a scalar role.
- hillclimb is a scalar role.
- judgment and prose is a scalar role.
- hardest tasks is a scalar role.
- how explorer is a scalar role.
- how explainer is a scalar role.
- why investigators is a scalar role.
- why synthesizer is a scalar role.
- reflect tooling is a scalar role.
- reflect judgment, divergent, synthesizer is a scalar role.
- arena runners is an ordered panel.
- arena cross-judge pool is an ordered panel.
- swarm workers is a scalar role.
- architect runners is an ordered panel.
- interrogate reviewers is an ordered panel.

## Native execution

Inspect pi-subagents docs/tool-reference.md before constructing subagent_workflow calls. Use awaited runs.run and runs.all inside native workflow scripts. Bind output on each child when downstream work needs a retained report. Read actual attribution and completion status. Tool names alone do not verify agent provenance or package versions.

Packaged agents with embedded worker rules (poteto-agent, comment-sicko, pstack-local-explorer, pstack-local-worker, pstack-explorer, pstack-explainer) omit the `Read <path>/worker.md before anything else.` kickoff line once native list/get metadata verifies this package's definition and current embedded rules within the current configuration. Any other agent, project/user shadow, replaced prompt (including `agentOverrides.systemPrompt`), stale definition, or unverifiable target requires `Read <absolute-Poteto-Mode-directory>/worker.md before anything else.`, or reporting a blocker if that path cannot be supplied.

For a command monitor, use MonitorCreate with command and onDone, retain monitorId, and stop through MonitorStop when no longer needed. A completion log alone does not prove a provider-visible wake. Keep the host active. Do not start duplicate controllers after restart without inspecting native state.
