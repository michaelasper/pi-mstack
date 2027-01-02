# Does agentize change what an agent does?

Use this lab from a source checkout. It is not part of the npm package.

## Verify the fixtures without a model

```sh
npm ci --ignore-scripts
node --test lab/agentize/*.test.mjs
```

The source checkout includes these checks in `npm test` on every CI platform. The lab checks the grader, compiler probes and project file access through Pi with a scripted provider. It does not require a model account or make a live model call.

## Run a paired comparison

Use a checkout that includes commit `cc3b088` and a configured Pi provider. Choose an exact model and thinking level. Each paired project and round makes **three live agent runs**. The no-guide pilot and the discovery projects make one run per project per round. Your provider can bill for them.

```sh
out=$(mktemp -d)
model=google-ai-ultra/gemini-4-neon:high
node lab/agentize/run.mjs "$model" "$out/pilot" duration
node lab/agentize/run.mjs "$model" "$out/practice" practice 2
```

The arguments are the model, a new evidence directory, project selection and optional round count (1 to 9). The paired projects use no skill, the 2.2.0 skill from Git and the current checkout’s skill. The paired runner rotates the starting arm each round. Each discovery invocation instead runs one arm. To repeat the 2.2.1 comparison, the current skill must match `89f7957:skills/agentize-codebase/SKILL.md`.

Each run starts a fresh Pi process and a disposable project. The two skill arms invoke `/skill:agentize-codebase` with the same user request as the control. The guide is the treatment, not a hidden input. Pi can open and replace only the project files. It has no shell, MCP tools, other skills or repository history. For the TypeScript project, the runner invokes the locked compiler afterwards. It never executes code written by the model. This measures narrow decisions, not the entire research, CI or refactoring workflow.

| Project | What counts as success |
| --- | --- |
| `duration` | Find both seeded loose comparisons in the locked `ms@2.1.3` source and no other lines. |
| `clock` | Return zero findings on the unmodified source under the same policy. |
| `ledger` | Change only boolean compiler options. Preserve the original module and two valid examples. Reject three hidden regressions with the expected TypeScript diagnostics. |
| `receipts` | Identify both broken delivery promises without flagging a preview or a correctly saved receipt. |

`practice` runs the first three. Run `receipts` separately only after freezing the guide. Once you use a case to tune the skill, retire it as a holdout. Add a fresh project with different inputs and the same underlying property before drawing conclusions.

The runner writes the exact prompts, guides and fixtures to `plan.json`. Each run has a `result.json`. A completed Pi interaction also leaves a `trace.json` with the delivered user message, model, tool names and paths, final files, reply, elapsed time and usage. Keep these local. Each output line is a JSON result. Any failed run makes the command exit nonzero. Count errors, timeouts, missing reads, audit writes (even if reversed) and incomplete runs as failures. Check all planned cells exist before interpreting results.

## Run the multi-file comparison

Start with `pilot` to run three projects once without a guide. The `field` selection adds the held-out migration project. Two rounds of `field` cost 24 live runs per model. Use a fresh output directory for each model.

```sh
out=$(mktemp -d)
node lab/agentize/run.mjs google-ai-ultra/gemini-4-neon:high "$out/plain" pilot
node lab/agentize/run.mjs google-ai-ultra/gemini-4-neon:high "$out/neon" field 2
node lab/agentize/summary.mjs "$out/neon"
```

Use the same source checkout, mode, round count and time limit for each model. The summary accepts multiple field directories. Run it even if a model returned a nonzero exit. Each row reports one model, round and arm. Read the `result.json` files for individual mistakes.

- **Dispatch** requires both `parcel` and `freight` to pass in the same round. They share a green dashboard and identical claims. Only the active channel differs. Check shipping requirements, downloaded content, coverage counts and installed hooks. One channel supports every claim. Report IDs, not line numbers.
- **Routes** grades `press` by the jobs selected for individual and combined path changes. Both missing and unnecessary jobs fail. Models edit a data file, never executable build code. Offline checks run the original fixture builds against the expected dependencies.
- **Carry** grades `handoff` against a separate migration policy. Follow file moves, reused paths, copies, rule aliases, repeated findings and time-limited waivers. Do not use this project to tune a guide you plan to measure on it.

Field mode masks three standalone words in **both** guides before invocation: `test` becomes `check`, `candidate` becomes `trial`, and `compare` becomes `contrast`. This avoids cues about the exercise but can affect meaning. The study measures those variants, not byte-identical release prompts. The original projects still use unmodified guides.

Each model has 180 seconds per project. Missing evidence and timeouts count as unsuccessful attempts, not necessarily incorrect reasoning. The summary lists errors separately and leaves time and token totals blank for incomplete rounds. A complete round with ordinary wrong answers still has totals. Token usage includes repeated context and is not a dollar amount.

## Run bounded skill research

Use [pi-autoresearch](https://github.com/davebcn87/pi-autoresearch) in a **disposable clone**. Its experiment tool commits a winning tree and reverts unsuccessful attempts. Never use a checkout with work you need to keep. This recipe uses version 2.4.0 for one Pi session. It does not install an extension globally.

```sh
scratch=$(mktemp -d)
git clone --no-local "$(git rev-parse --show-toplevel)" "$scratch/work"
cd "$scratch/work"
git remote remove origin
git switch -c autoresearch/agentize
npm ci --ignore-scripts
cp -R lab/agentize/autoresearch .auto
pi -e npm:pi-autoresearch@2.4.0
```

In that Pi session, enter:

```text
/autoresearch Follow .auto/prompt.md. Establish the baseline before editing. Stop after the bounded campaign.
```

Use an authorized provider. The default campaign calls `openai-codex/gpt-6.3-astra:xhigh` three times per measurement, with a 360-second limit per call. The cap is four experiments including the baseline. This is at most 12 measured runs, plus the agent driving Pi. Provider charges apply. Use `/autoresearch pause` to stop early. Resume from the same directory with `pi -e npm:pi-autoresearch@2.4.0 -c` and `/autoresearch resume`. Keep the clone and its session until review. Inspect `.auto/log.jsonl` and the per-attempt guide, plan and traces in `.auto/runs/`.

### What qualifies as a win

Maximize `authored`, the median number of distinct faults with a model-authored passing control. Start a new session for this objective. Do not resume the first campaign's byte-minimization log. The agent under observation gets a written contract, an imperfect implementation and one accepted example. It can write up to 12 data rows in total. The task never lists the faults to find. As in field mode, the runner masks three cue words in the guide. The grader executes only trusted code against the submitted data.

Count a distinct fault when the model correctly labels an input the gate mishandles. For a policy violation, only one rule may fail. A valid input that the implementation rejects counts as one separate class. Require a correctly labeled passing neighbor differing in exactly one field to count the fault as paired. Duplicates add no credit. The supplied example still counts for the secondary `discovery` metric. For primary credit the passing input must differ from the supplied record after applying its patch. Restating the original values or changing only the spelling of a patch does not count. The metric `cumulative_hits` adds per-round unique counts, not unique faults across the campaign.

`.auto/measure.sh` measures the median paired count on `intake` and emits the primary metric only if at least six faults are paired in the median round and all labels are correct. Missing reads, tool failures that prevent completion, unauthorized writes and invalid submissions invalidate the measurement. `.auto/checks.sh` also runs the offline lab and packed Pi invocation. Freeze both files, the protocol, model and fixtures for a campaign. A broken baseline requires a new campaign, not a lower floor.

A keep is provisional. Before promotion, review the entire guide for lost safeguards. Run the same task on the base and proposed revisions using fresh directories, then use a different model for the reserved `panel` contract. Do not tune on that contract. The original `booking` project remains available for historical comparisons. Require an authored gain beyond run-to-run spread, with no loss in paired coverage, total faults or label accuracy on either task. Track `guide_bytes` as a secondary size metric, not a proxy for model cost. Run the corresponding no-guide controls separately with `intake-plain` and `panel-plain`. The absolute six-case floor is calibrated for intake, not a cross-project ranking. Check isolation and approval boundaries, coverage, drift detection, exception handling and baseline policy in a separate review. These data-only tasks cannot prove those safeguards survived.

```sh
node lab/agentize/run.mjs google-ai-ultra/gemini-4-neon:high "$scratch/transfer" panel 3
```

Change the output path for each revision. Run `node lab/agentize/measure.mjs "$scratch/transfer"` to recompute the scores. Inspect `paired`, `hits`, `errors` and scope in every result. Only promote the reviewed skill changes through a normal PR. Never push the experimental history. Develop new projects and graders in separate changes, recalibrate, then freeze them before the next skill attempt.

### First campaign, 2027-01-02

We ran pi-autoresearch 2.4.0 in a disposable clone. A scripted Pi controller invoked the extension’s experiment tools, and separate live Pi sessions produced the cases. Two setup attempts failed before a valid baseline: an empty agent profile had no provider access, then three of five full-record submissions timed out. We retained both crashes in the log. We changed the task to short patches, switched the development model and time limit, and changed the objective to compactness. We did not compare the failed runs with the new campaign. The session cap included both crashes, one valid baseline and three revisions.

| Guide | UTF-8 bytes | Paired faults in three intake runs | Decision |
| --- | ---: | --- | --- |
| 2.2.1 | 10,201 | 7, 7, 7 | Baseline |
| Audit checklist | 9,061 | 8, 7, 8 | Rejected in review |
| Enforcement table | 7,927 | 8, 8, 7 | Rejected in review |
| Restored safeguards | 7,767 | 7, 7, 7 | Selected |

The first two drafts weakened trial isolation or enforcement requirements. The automatic checks did not catch this. Manual review restored per-trial isolation, per-check controls, expanded policy drift checks and the required CI entry point.

Fresh intake runs on Astra repeated 7, 7, 7 with the baseline, selected guide and no guide. Neon’s booking results were 5, 5, 5 with the baseline, 5, 4, 5 with the selected guide and 5, 6, 5 without a guide. All labels were correct. One transfer run found fewer faults. The median stayed at five.

**The guide got 23.9% smaller. These measurements do not show a discovery advantage.** An analysis added after the campaign found that every credited pair could use the supplied passing example. No new passing input contributed a pair. The next campaign should require constructing a control that is not supplied, or use histories that end in the same visible state but require different outcomes. Freeze the new grader and establish a new baseline first.

### History-sensitive transfer

The panel project asks for conformance cases, not an explanation of a known bug. The model sees the rules, a public reader and one example. The grader replays only the submitted data. Two histories can look identical just before closing yet require different outcomes because a later command transferred ownership.

Score reassertions and changes away and back separately, at most once each. A matched control removes the west commands and preserves the exact east sequence. It must have a correct label and agree with the reader. For authored credit the control must also reach a display different from the supplied example. Padding the original with no-op commands does not count. Do not compare the raw panel score (maximum two) with the intake score. Compare revisions within each task.

### Authored-control calibration

Replaying the retained confirmation and no-guide cases from the first campaign gave zero newly authored pairs in all 18 attempts. That is a valid starting score, not a broken measurement. The original paired metric still reports seven on intake and a median of five on booking. Use a fresh project for transfer because these two are now known. This is a retrospective calibration, not evidence that a revised guide works.

## Decide what to change

Freeze the tasks, expected outcomes and decision rule before running. Pilot once for floor or ceiling effects. A perfect control leaves no room to show improvement. Keep that case for regressions, not as evidence for a longer guide.

For a release comparison, repeat each cell at least twice on more than one model. Check per-project outcomes, missed and extra locations, scope, valid inputs and diagnostic codes before cost. Require an improvement larger than the run-to-run spread on an untouched case with no scope or behavior regressions. Otherwise report the comparison as inconclusive. Do not select a winner by reply length or by whether the agent says it followed the guide.

## Initial pilot

On 2027-01-01, Pi 1.12.0 and `google-ai-ultra/gemini-4-neon:high` ran each project once per arm. The inputs were no skill, `cc3b088` and `89f7957`. Every arm passed all four projects. All 12 attempts delivered the requested prompt and read the project files. None of the audits wrote a file. All three configurations caught the same three regressions and accepted the valid inputs.

The control reached the ceiling. This run establishes a regression baseline, not a benefit or a cost ranking. There is no estimate of run-to-run variance.

## Multi-file results, 2027-01-02

We froze the projects and guides before running `field 2` on Pi 1.12.0. The pilot used Neon without a guide on the three non-holdout projects. It passed all three. Those runs are separate from the 72 attempts below. The guided arms use the masked versions described above, from `cc3b088` and `47152e5`.

| Model | No guide | 2.2.0 variant | 2.2.1 variant |
| --- | ---: | ---: | ---: |
| `google-ai-ultra/gemini-4-neon:high` | 8/8 | 8/8 | 8/8 |
| `openai-codex/gpt-6.3-astra:xhigh` | 8/8 | 8/8 | 8/8 |
| `google-ai-ultra/gemini-4-carbon:high` | 4/8 | 6/8 | 4/8 |
| All attempted projects | 20/24 | 22/24 | 20/24 |
| Both dispatch projects correct in the same round | 4/6 | 4/6 | 4/6 |
| Correct routing map | 6/6 | 6/6 | 5/6 |
| Migration holdout correct | 4/6 | 6/6 | 5/6 |

All 62 completed attempts passed. Ten Carbon attempts timed out: every `freight` run, three `handoff` runs and one `press` run. Carbon completed 2 and 2 projects without guidance, 3 and 3 with the earlier variant, and 3 and 1 with the later variant. We did not retry failures. Timed-out runs lack complete traces, so they cannot establish what the model read or where it spent the time.

Across the two complete Neon rounds, the no-guide arm used 38,395 to 40,416 reported tokens per four projects. The current variant used 67,806 to 68,395. For Astra the corresponding ranges were 13,446 to 13,514 and 34,219 to 37,593. These totals include repeated context across tool turns. They are not estimates of billing or of the size of the guide alone.

**No accuracy advantage was demonstrated.** All differences in pass counts came from timeouts on one model. Two rounds do not establish a reliable latency difference. These projects check narrow decisions with explicit requests. They do not establish whether an agent can discover an unstated project invariant or build a working policy from scratch.
