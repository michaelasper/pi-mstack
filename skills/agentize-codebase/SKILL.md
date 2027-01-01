---
name: agentize-codebase
description: Use when a repository needs strict language-specific coding standards for agents, a lint debt assessment, or enforceable style rules with tests, CI and a behavior-preserving refactor.
---

# Agentize a codebase

Make the next agent’s mistakes cheap to detect. For each recurring failure, ask what must stay true across implementations. Write the rule about that property. Keep the incident as a regression case. Test a different case that violates the same rule and a similar case that should pass.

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

**Change one thing at a time.** Run existing checks unchanged. Generate real config and run the proposed checks without fixes on the same snapshot with the same pinned tools. Keep fixtures out of the measurement. In a separate trial, prove each check visits its intended files with a known violation and a passing control. Verify the expected diagnostic, not merely a nonzero exit.

**Isolation includes cleanup.** Give each revision its own disposable copy. Record initial status and pre-existing edits, including untracked files. Contain outputs before any revision switch, since ignore rules can differ. Check status and contents after teardown. Never run a blanket clean. Report cleanup separately from test results.

Choose probes that could disprove the rule. For example:

- **Control hidden inputs.** Vary time, locale or randomness at meaningful boundaries. For date logic, inject a clock and cross month and year boundaries without changing the host clock. A repeatable boundary failure is not a flake.
- **Prove each input matters.** Vary one input at a time, then combine them through every real reader. Assert outcomes. For high-risk shared fixtures, show that dropping an input or reversing precedence breaks a named case.
- **Investigate a limit before raising it.** Flag shrinking margins. Compare individual steps with the base under like conditions. Fix regressions first. Document the bottleneck and evidence for any new limit.

Put measurements in a dated report, not the guide. Include the tree, commands, versions, platforms, elapsed times, exit statuses and coverage. Separate existing failures, new diagnostics, exclusions, flakes and checks that could not run. Reproduce suspected flakes without retrying to green. Never count a crashed or empty scan as clean.

For each workspace and rule, give affected files, finding counts, severity, a representative file:line and remedy. Estimate cleanup by batch. Separate safe mechanical fixes from judgment calls.

**Audit stops here.** Return the trial config or patch as text, research citations, findings and proposed rollout. Ask whether to proceed with enforcement.

## Enforce: document what runs

Extend the existing guide or create `docs/reference/style-guide.md`. Link it and the fast verification command from the repository’s agent instructions. Pin compatible tools through existing manifests and locks. Preserve existing gates. Run policy tests and drift checks through one deterministic, non-mutating entry point locally and in CI. Keep autofix separate.

**Distinguish intent from evidence.** Give each rule a stable ID and a guide row. Reserve namespaces by area for parallel authors. Record the property, scope, rationale, versioned source, named entry point, config, diagnostic or test ID, required environments and triggers.

- **Enforced** means required CI runs the check, passes its policy tests and blocks violations. A skipped test proves nothing.
- **Planned** means proof is missing, including when no runner can execute the check.
- **Review** names who checks what and when. Turn repeated corrections into regression tests. If static analysis cannot express a rule, test the behavior or centralize it in a tested helper and check that callers use it.

**Make the remedy fit the failure.** Include the rule ID and a concrete correction in custom diagnostics. Map native diagnostics to IDs without rewriting them. If an exception applies, name its conditions and location. Keep narrow exceptions beside the check with a reason, owner and removal condition. Test hand-maintained lists against actual usage.

## Test the checks themselves

Run deliberate failures in disposable copies. Keep bad fixtures out of production scans. Print expected findings only on mismatch.

**Test the property, not one spelling.** Run passing and failing fixtures through the real config. Assert the rule and location. Cover lookalikes, exclusions and overrides. Before a custom check blocks, have a non-author try alternate forms. Save misses as fixtures and replay existing cases unchanged on rewrites.

**Missing evidence is not success.** Define the expected files, targets and tests independently of the report. Compare them with structured results for the exact tree and environment. Require explicit passes for required tests. Prove the gate rejects a skipped test, missing target, unlinked file, unexpected exclusion, invalid threshold or malformed report as applicable.

**Compare meaning, not command text.** Automate a two-way check between every guide page and the effective rules. Include expanded presets, overrides, custom scripts and named tests. Test that duplicate IDs, undocumented checks, disabled rules, missing evidence and narrower coverage fail with the affected ID. Distinguish documented opt-outs from drift.

**Check the result people will use.** Combine two independent changes that pass alone. Verify both contributions survive without updating incidental totals. Prefer build-time generation. Compare two clean generations for determinism. If outputs must be committed, regenerate and compare on the merged tree.

**Skipping work requires evidence.** Document how selection varies by event and platform. Derive dependencies from actual inputs, including docs and config. Replay selective checks against recent full runs. Turn each missed dependency into a test. Run the full check when uncertain.

**Check whether a required gate actually blocks.** Record who can bypass it. If agents can, report merges without passing checks on the reviewed head. Use existing evidence or synthetic records. Never bypass a gate to test it or change protections without approval.

## Refactor and prove the result

Protect behavior with characterization tests first. Separate mechanical fixes from semantic edits. Work in small batches by rule and workspace. Inspect diffs, rerun targeted tests and remeasure after each. Never reset user work, edit generated output directly, relax rules, delete tests or add blanket suppressions to get green.

Aim for zero findings. If blocked, report what remains. Ask before reducing scope or adopting a temporary baseline. Do not install a failing gate or rely on a future merge to turn warnings into enforcement.

**Track which violations remain, not just how many.** For an approved baseline, compare the branch with its merge base under the same policy. Recheck the merged tree against the current target before landing. List old findings and block new ones from day one. Match stable identities and multiplicity, not per-file counts. Test that adding, duplicating or swapping a violation fails, unrelated edits pass and fixes reduce the allowance. Remove resolved entries. Record ownership and expiry.

Run full verification, build and relevant tests on a clean isolated copy of the final tree. Report comparable before and after counts, changed paths, reproduction commands, exceptions and gaps. Separate local results from CI evidence. State what remains blocked.
