---
name: agentize-codebase
description: Use when a repository needs strict language-specific coding standards for agents, a lint debt assessment, or enforceable style rules with tests, CI and a behavior-preserving refactor.
---

# Agentize a codebase

Make agent mistakes cheap to catch. Write rules for invariants across implementations, keep incidents as regression cases, and test another violation and valid control.

## Boundary

Honor explicit mode and scope. Otherwise ask once and wait: "Should I **audit** with temporary checks and show the cost first, or **enforce** the rules, install the checks, and refactor the code?" Treat "show me first" as audit. Clarify conflicts before writing.

- **Audit.** Build and run checks only in a disposable copy outside the repo. Touch no checkout, Git metadata, dependencies, CI, or agent instructions. Stop after reporting to offer enforcement. High counts never permit fixes.
- **Enforce.** Measure first, then add guide, tests, gates, and scoped cleanup. Get separate approval to publish, push, alter public behavior, or upgrade language targets.
- **Safety.** Follow repo instructions, preserve existing edits, inspect scripts first. Isolate caches, installs, and generated output in every trial, even single-revision runs. Never copy secrets, use live services, or upload private code. Ask before unapproved installs, external writes, or costly runs. Report missing isolation or tooling. Never audit in place.

## Research

1. Map workspaces, languages (SQL, scripts, config), frameworks, pinned toolchains, lockfiles, supported versions, rules, verify commands, CI, hot paths, tests, repeat review fixes. Track owned, generated, vendored provenance. Cover generators and integration checks. Log revision, status, local and untracked edits.
2. Per scoped language, cite version-matched primary sources (idioms, compiler diagnostics, framework docs, installed linter catalog): link or path, version, section. Check repo examples (fit, conflict, deferral). Offline, use installed docs, label unverified rules non-blocking.
3. Cover correctness, types, errors, lifetimes, concurrency, boundaries, tests, relevant formatting, domain invariants. Prefer compiler, existing formatter or linter, focused check or behavior test, then **review**, no overlap. Audit strict presets per rule with disabled trade-offs. Enabling all switches is not rigor.

## Trial and report

Change one factor per run on one snapshot with pinned tools.

- Run existing checks unchanged via repository runner, then real proposed configs without fixes, excluding fixtures.
- Separately prove each check hits target files with a violation and valid control, asserting expected diagnostics (not nonzero exit alone).
- Isolate causes via a minimal failure and nearby one-change contrast. Review outputs, exported artifacts, and behavior at real consumer paths, not diagnostics alone.
- Control hidden inputs (time, locale, randomness) at boundaries without host mutation (inject clock across month and year). Repeatable boundary failures are not flakes.
- Vary one input, combine via each real reader, assert outcomes. On shared fixtures, prove dropping an input or reversing precedence breaks a named case.
- Flag shrinking margins. Before raising limits, compare steps to base under like conditions, fix regressions first, log bottleneck and proof.
- Use one disposable copy per revision. Contain outputs before switching (ignore rules differ). Check status and contents after teardown, never blanket-clean, report cleanup separately from test results.
- Write a dated report (not the guide): tree, commands, versions, platforms, times, exits, intended versus checked coverage denominators (explain per-platform changes). Split prior failures, new findings, exclusions, flakes (reproduced, never retried to green), unrun checks. Crashed or empty scans are never clean. Per workspace and rule: files, counts, severity, `file:line`, remedy, safe mechanical versus judgment batches.

**Audit stops here.** Return config or patch text, citations, findings, rollout plan. Ask to enforce.

## Enforce

Extend the guide or add `docs/reference/style-guide.md`, linked with the fast verify command in agent instructions. Pin compatible tools via existing manifests and locks. Keep existing gates. Run policy tests and drift checks via one deterministic, non-mutating local and CI entry point, separate from autofix.

Give each rule a stable area-namespaced ID and guide row: property, scope, rationale, versioned source, entry point, config, check or test ID, environments, triggers. Mark **Enforced** only if required CI runs, passes policy tests, blocks (skipped tests prove nothing), **Planned** if proof or runner is missing, **Review** with owner, scope, timing. Turn repeat fixes into regression tests. Enforce non-static rules via behavior tests or a tested helper checked on callers.

Put rule ID and fix in custom diagnostics. Map native diagnostics to IDs unchanged. Give exceptions location and conditions, keeping narrow ones beside checks (scope, reason, owner, removal). Test manual lists and exceptions against usage.

## Test checks

Run deliberate failures in disposable copies, exclude bad fixtures from production scans, print expected findings only on mismatch.

- Run pass and fail fixtures via real config and repository runner across lookalikes, exclusions, overrides, asserting rule ID and location. Have a non-author try alternate forms before custom checks block, save misses, replay prior cases unchanged on rewrites.
- Define expected files, targets, tests outside reports. Match structured output to exact tree and environment with explicit passes. Prove rejection of skipped tests, missing targets, unlinked files, unexpected exclusions, invalid thresholds, malformed reports.
- Automate two-way drift checks across every guide page and effective rules (expanded presets, overrides, scripts, named tests) by meaning, not command text, splitting documented opt-outs from drift. Test both directions so duplicate IDs, undocumented checks, disabled rules, missing evidence, narrowed coverage fail with the ID.
- Merge two independent passing additions and prove both survive without updating incidental totals. Prefer build-time generation, prove two clean builds match, regenerate and diff committed outputs after merge.
- Document event and platform selection, derive inputs from docs, config, code, replay selective against recent full runs, test each miss, run full checks if uncertain.
- Record who can bypass gates. If agents can, report merges lacking passing checks on reviewed heads. Prove blocking via existing or synthetic records. Never bypass a gate to test it, or alter protections without approval.

## Refactor

Add characterization tests first. Split mechanical and semantic batches by rule and workspace. Check diffs, targeted tests, counts after each.

Aim for zero findings. Report what remains if blocked. Get approval before cutting scope or adding a baseline. Never ship failing gates, defer warning enforcement, reset user work, directly hand-edit generated outputs, relax rules, delete tests, or add blanket suppressions.

- **Baseline.** Compare branch to merge base under one policy, rechecking merged trees against target before landing. List old findings (owner, expiry), block new ones from day one, drop fixed entries. Match stable identity and multiplicity, not per-file counts. Prove additions, duplicates, swaps fail, unrelated edits pass, fixes shrink allowance.
- **Final proof.** Run full checks, build, tests in a clean isolated copy of the final tree. Report comparable before and after counts, changed paths, rerun commands, exceptions, gaps, blockers, splitting local from CI evidence.
