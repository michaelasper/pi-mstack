# Local session insights

`/pstack insights [--days N] [--samples] [--suggest]` writes a private Markdown report. It works headlessly and can run while the agent is busy unless `--suggest` is set. The default command does not contact providers, look up credentials, run native tools, or send a model request.

- `--days N` selects the trailing N × 24 hours through invocation, inclusive, in UTC. The default is 30 days; valid values are 1–3650. Flags can appear in any order, once each.
- `--samples` adds up to five short correction excerpts. They may contain sensitive text despite best-effort credential masking. Without this flag the report never quotes user messages. Tool output bodies are never quoted.
- `--suggest` offers an optional model pass. It requires an idle session and confirmation UI. Before sending anything, Pi names the exact configured `judgment and prose` model and asks to share **aggregate numeric metrics only**. No labels, paths, samples, or transcript text are sent, even when combined with `--samples`. A second confirmation controls whether up to five proposed rules appear in the report. The command never edits `AGENTS.md`. If the model is blocked, sharing is declined, or the request fails, the local report remains available; no other model is tried.

## Scope and retention

Insights scans version-3 transcripts from all projects under Pi's agent-directory `sessions/` store, including the standard native subagent layouts. It does not follow symlinks, custom session directories, artifact references or a path outside that store. It uses stored entry timestamps, not file modification times. An earlier entry may establish branch state without contributing to counts. Copied fork history establishes state but is not counted again; uncertain fork ancestry, unsupported or missing records, and unmatched results appear in coverage diagnostics. A missing sessions directory produces an empty report. The scan is bounded by each file's initial length and skips records over 8 MiB.

The command prints the report location and a warning if evidence is partial. It writes one new `0600` file at `<agent-dir>/pstack/insights/<UTC-timestamp>-<uuid>.md`, with directories created as `0700` where needed. It never writes sessions, settings, or project files, nor does it overwrite previous reports. Reports remain on disk until you remove them. Review any report before sharing: even without samples, validated tool, agent, and model labels can identify your setup.

## What the report counts

| Area | Evidence and limits |
| --- | --- |
| Usage | A parent or child counts when it has stored message, custom-entry, or compaction activity in the window. A mode-on parent has explicit on evidence or an active persisted mode section on at least one branch in that window. Unknown means no mode evidence, not mode off. Skill expansions and successful bundled file reads are counted separately. Compactions and aborts are counted from their actual entries. |
| Delegation | Execution requests exclude management calls. Structured batches enumerate requested children; an opaque workflow is one request. Outcomes are for requests, so one rejected batch is not a series of failed child launches. A later failed run requires a matching completion notice. Requested selectors and observed child models are separate counts, with run linkage shown where available. |
| Scheduler | Successful creates, deletes, stops and explicit loop completions are counted from structured results. Pauses, duplicate tombstones, and rejected operations do not count as successful lifecycle actions. `monitor:done` and delivered one-shot loop wakes also provide completion evidence; a recurring wake does not. Silent terminal transitions cannot be reconstructed. |
| Friction | Tool error rates divide errored matched results by all matched results, not calls. Retries are adjacent calls with equal names and arguments on the same branch, ignoring results and stopping at a new user turn or compaction. Errors use fixed categories. Bash sleep counts are lexical indicators, not inferred intent. Short correction candidates are parent user messages starting with “no”, “stop”, “don't”, or “actually”; they do not establish dissatisfaction. |
| Pstack checks | Historical role tables establish known explorer and explainer comparisons. Generic subagent selectors can show table membership, but their intended role is unknown. The retry check observes omitted or substituted selectors on the next request for a single agent after a rejected explicit selector on the same branch. Playbook coverage divides mode-on parents with at least one successful read while enabled by all mode-on parents. Unopened playbooks are those not observed in the window. Worker overhead counts successful `worker.md` reads per child, excluding inherited fork history. |

These are observations, not compliance findings. No denominator is shown as zero percent when it is empty. Rankings are limited to the top 20 labels.
EOF
