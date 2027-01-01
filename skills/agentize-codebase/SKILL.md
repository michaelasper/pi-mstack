---
name: agentize-codebase
description: Use when a repository needs strict language-specific coding standards for agents, a lint debt assessment, or enforceable style rules with tests, CI and a behavior-preserving refactor.
---

# Agentize a codebase

Make the next agent’s mistakes cheap to detect. A rule needs a way to prove it works, not just a paragraph in a prompt.

## Choose the boundary

Honor an explicit choice and scope. Otherwise ask once and wait: “Should I **audit** with temporary checks and show the cost first, or **enforce** the rules, install the checks and refactor the code?” Treat “show me first” as audit. If instructions conflict, clarify before writing.

- **Audit:** Build and run candidate checks in a disposable copy outside the project. Return the report and reproducible config or patch in the response. Do not change the original checkout, Git metadata, dependencies, CI or agent instructions. Stop after the report and offer enforcement. A large count is not permission to fix it.
- **Enforce:** Measure first, then implement the guide, tests, gates and cleanup in the agreed scope. Do not publish, push, change public behavior or upgrade language targets without separate approval.

For either path, respect repository instructions and existing edits. Inspect scripts before running them. Keep caches, installs and generated output isolated during trials. Do not copy secrets, use live services or upload private code. Ask before unapproved installs, external writes or costly runs. If isolation or tooling is unavailable, report the gap instead of falling back to an in-place audit.

## Research the actual codebase

1. Map workspaces, languages (including SQL, scripts and config), framework boundaries, pinned compilers/runtimes, lockfiles, supported versions, existing rules, verification commands and CI. Sample hot paths, tests and repeated review corrections. Identify owned, generated and vendored files by provenance; keep generators and integration checks covered. State which revision and local edits the trial represents.
2. For **each scoped language**, consult version-matched primary sources: official language idioms, compiler diagnostics, framework guidance and the installed linter’s rule catalog. Cite links or local documentation paths, versions and relevant sections. Check applicability against real examples here. Record why a recommendation fits, conflicts or is deferred. If offline, use installed references; label unverified proposals and keep them out of blocking gates.
3. Propose a strict policy for correctness, types, errors, resource lifetimes, concurrency, module boundaries, tests and formatting where relevant. Include domain invariants from the project. Prefer compiler → existing formatter/linter → focused static check or behavioral test → explicit **review**. Avoid overlapping tools. Evaluate strict presets rule by rule; document disabled rules and trade-offs. Do not equate enabling every switch with rigor.

## Build the trial and measure

Use a separate disposable copy per revision. Record the starting tree, status and pre-existing edits, including untracked files. If you must switch revisions in a trial copy, contain its outputs before switching back. Ignore rules can change. Verify the original status and file contents after teardown. Never run a blanket clean. Report test and cleanup results separately.

Run existing checks unchanged. Generate real config for the proposed checks. Run them with fixes off on the same snapshot using the pinned tools and repository runner. In a separate trial, prove each check visits the intended files with a known violation and a passing control. Verify the expected diagnostic, not merely a nonzero exit. Keep fixtures and trial edits out of the measurement.

Use these probes where relevant. Report any missing evidence.

- **Calendar:** Rerun date-sensitive cases with a test clock at a month boundary and on January 1 in the relevant time zone. Compare outcomes. Never change the host clock. A repeatable boundary failure is not a flake.
- **Shared fixtures:** For high-risk rules, vary one input at a time, then combine them through each language’s real reader. Assert outcomes. For example, quiet hours defer delivery, but mute always suppresses it. Dropping the quiet flag must break the quiet-only case. Reversing precedence must break the combined case.
- **Timeouts:** Flag tests that use over half their time limit for investigation, not automatic failure. Before raising a limit, compare step timings against the base under like conditions. Fix regressions first. Record the slow step and cause beside any justified increase.

Put measurements in a dated report, not the guide. Include the tree, commands, versions, platforms, elapsed times, exit statuses and coverage. Separate existing failures, new diagnostics, exclusions, flakes and checks that could not run. Reproduce suspected flakes without retrying to green. Never count a crashed or empty scan as clean.

For each workspace and rule, give affected files, finding counts, severity, a representative file:line and remedy. Estimate cleanup by batch. Separate safe mechanical fixes from judgment calls.

**Audit stops here.** Return the trial config or patch as text, research citations, findings and proposed rollout. Ask whether to proceed with enforcement.

## Enforce: document what runs

Extend the existing guide or create `docs/reference/style-guide.md`. Link it and the fast verification command from the repository’s agent instructions. Pin compatible tools through existing manifests and locks. Preserve existing gates. Run policy tests and drift checks through one deterministic, non-mutating entry point locally and in CI. Keep autofix separate.

- Give each rule a stable ID and a guide row. Reserve namespaces by area for parallel authors. Record scope, rationale, versioned source, named entry point, config, diagnostic or test ID, and required platforms and events. Keep exact invocations in the run report.
- Mark rules **enforced** only with passing CI evidence on the required runners. Mark rules without a capable runner **planned**. A skipped canary (a case that proves a check works) is unproven. For **review** rules, name who checks what and when. Turn repeated feedback into a regression test. If static checks cannot express the invariant, consider a tested shared helper and check that callers use it.
- Keep narrow exceptions beside the check with a reason, owner and removal condition. Test hand-kept lists against actual usage on each platform. Give the rule ID and a case-specific fix in custom diagnostics. Name the exception list and when it applies. Map native diagnostics to IDs without rewriting their output.

Example: for Python rule `PY01` with [Ruff E711](https://docs.astral.sh/ruff/rules/none-comparison/) enabled, `if value == None:` must trigger E711 and `if value is None:` must pass. Use framework null predicates for overloaded equality. Never bulk-rewrite it.

## Prove each gate can fail

Use disposable copies for deliberate failures. Assert the rule ID and location where applicable. Print expected fixture findings only on mismatch.

| What to prove | How to test it |
| --- | --- |
| The check detects the violation | Run valid failing and passing fixtures through the real config, including lookalikes, exclusions and workspace overrides. Keep bad fixtures out of production scans. Before a custom check blocks, have a non-author try alternate spellings. Save each miss as a fixture. Replay all old cases unchanged on rewrites. |
| The required subjects ran | Compare an independent inventory of expected files, targets and tests with the runner’s structured report for this tree. Require an explicit pass for each required test. Try a skip, missing target, unbuilt package, unlinked source and unexpected exclusion. Each must fail, as must an empty or malformed report or invalid threshold. Printed text is not proof. |
| The guide matches enforcement | Automate a two-way comparison of all guide pages with effective lint rules, expanded presets, overrides, custom scripts and named tests. Compare IDs and actual scope, not command substrings. Reject duplicate definitions, undocumented checks and enforced rows with disabled rules, narrower coverage or missing canary evidence. Test each change. Distinguish opt-outs, planned rules and review notes. |
| Correct changes still pass together | Compare identities, not incidental totals or source spelling. Prefer build-time generation. Generate twice from clean inputs and compare outputs. If outputs must be committed, regenerate and compare on the merged tree. Combine two independently passing additions and verify both survive. |

If CI selects checks by path, derive dependencies from actual inputs, including docs and config. Document differences by event and platform. Replay recent merges against full runs. Add a regression case for every missed dependency. Run the full check when selection is uncertain.

Record who can bypass required checks. If agents can, report merges without passing checks on the exact reviewed head. Use existing evidence or synthetic records. Never bypass a gate to test it or change repository protections without approval.

## Refactor and prove the result

Protect behavior with characterization tests first. Give tests that depend on today’s date a controlled clock. Separate mechanical fixes from semantic edits. Work in small batches by rule and workspace. Inspect diffs, rerun targeted tests and remeasure after each. Never reset user work, edit generated output directly, relax rules, delete tests or add blanket suppressions to get green.

Aim for zero findings. If blocked, report what remains. Ask before reducing scope or adopting a temporary baseline. Do not install a known-red gate or call a warning enforcement. Do not wait on another branch to activate a rule.

With approval, compare the branch with its merge base under the same policy. Recheck the merged tree against the current target before landing. List old findings and block new ones from day one. Match stable identities and multiplicity, not per-file counts. Test that adding, duplicating or swapping a violation fails, unrelated edits pass and fixes reduce the allowance. Remove resolved entries. Record ownership and expiry.

Run full verification, build and relevant tests on a clean isolated copy of the final tree. Report comparable before and after counts, changed paths, reproduction commands, exceptions and gaps. Separate local results from CI evidence. State what remains blocked.
