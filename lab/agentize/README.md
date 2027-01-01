# Does agentize change what an agent does?

Use this lab from a source checkout. It is not part of the npm package.

## Verify the fixtures without a model

```sh
npm ci --ignore-scripts
node --test lab/agentize/*.test.mjs
```

The source checkout includes these checks in `npm test` on every CI platform. The lab checks the grader, compiler probes and project file access through Pi with a scripted provider. It does not require a model account or make a live model call.

## Run a paired comparison

Use a checkout that includes commit `cc3b088` and a configured Pi provider. Choose an exact model and thinking level. Each project and round makes **three live agent runs**. Your provider can bill for them.

```sh
out=$(mktemp -d)
model=google-ai-ultra/gemini-4-neon:high
node lab/agentize/run.mjs "$model" "$out/pilot" duration
node lab/agentize/run.mjs "$model" "$out/practice" practice 2
```

The arguments are the model, a new evidence directory, project selection and optional round count (1 to 9). The runner uses no skill, the 2.2.0 skill from Git and the current checkout’s skill. It rotates the starting arm each round. To repeat the 2.2.1 comparison, the current skill must match `89f7957:skills/agentize-codebase/SKILL.md`.

Each run starts a fresh Pi process and a disposable project. The two skill arms invoke `/skill:agentize-codebase` with the same user request as the control. The guide is the treatment, not a hidden input. Pi can open and replace only the project files. It has no shell, MCP tools, other skills or repository history. The runner invokes the locked compiler afterwards, never code written by the model. This measures narrow decisions, not the entire research, CI or refactoring workflow.

| Project | What counts as success |
| --- | --- |
| `duration` | Find both seeded loose comparisons in the locked `ms@2.1.3` source and no other lines. |
| `clock` | Return zero findings on the unmodified source under the same policy. |
| `ledger` | Change only boolean compiler options. Preserve the original module and two valid examples. Reject three hidden regressions with the expected TypeScript diagnostics. |
| `receipts` | Identify both broken delivery promises without flagging a preview or a correctly saved receipt. |

`practice` runs the first three. Run `receipts` separately only after freezing the guide. Once you use a case to tune the skill, retire it as a holdout. Add a fresh project with different inputs and the same underlying property before drawing conclusions.

The runner writes the exact prompts, guides and fixtures to `plan.json`. Each run has a `result.json`. A completed Pi interaction also leaves a `trace.json` with the delivered user message, model, tool names and paths, final files, reply, elapsed time and usage. Keep these local. Each output line is a JSON result. Any failed run makes the command exit nonzero. Count errors, timeouts, missing reads, audit writes (even if reversed) and incomplete runs as failures. Check all planned cells exist before interpreting results.

## Decide what to change

Freeze the tasks, expected outcomes and decision rule before running. Pilot once for floor or ceiling effects. A perfect control leaves no room to show improvement. Keep that case for regressions, not as evidence for a longer guide.

For a release comparison, repeat each cell at least twice on more than one model. Check per-project outcomes, missed and extra locations, scope, valid inputs and diagnostic codes before cost. Require an improvement larger than the run-to-run spread on an untouched case with no scope or behavior regressions. Otherwise report the comparison as inconclusive. Do not select a winner by reply length or by whether the agent says it followed the guide.

## Initial pilot

On 2027-01-01, Pi 1.12.0 and `google-ai-ultra/gemini-4-neon:high` ran each project once per arm. The inputs were no skill, `cc3b088` and `89f7957`. Every arm passed all four projects. All 12 attempts delivered the requested prompt and read the project files. None of the audits wrote a file. All three configurations caught the same three regressions and accepted the valid inputs.

The control reached the ceiling. This run establishes a regression baseline, not a benefit or a cost ranking. There is no estimate of run-to-run variance. The next useful case should require discovering an unstated dependency across files rather than applying an explicit local rule.
