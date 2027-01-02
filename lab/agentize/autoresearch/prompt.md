# Agentize discovery

Reduce the amount of text the agent must read while preserving the ability to produce independently verifiable counterexamples. Aim for at least 20% fewer bytes. Edit only `skills/agentize-codebase/SKILL.md`. Preserve both modes, consent, isolation, research, enforcement and cleanup. Do not name any scenario, tool, benchmark or expected answer. Do not inspect hidden fixtures or use project-specific shortcuts. No network or external writes except the configured measurement. No pushes.

Use `experiment_set` once with name "Agentize compactness", metric_name "guide_bytes", metric_unit "bytes", direction "lower" and max_iterations 4. Call `experiment` before editing to establish the baseline. Use the default command and timeout_seconds 1100 for each call. Keep ties off. Never run a second baseline after a poor result.

The measurement runs three isolated attempts with the same model. Lower guide size is better. Require zero wrong labels and a median of at least six distinct paired failures. Each round counts distinct failures demonstrated separately from a one-input passing control. A wrong expected outcome zeros that round. Scope, delivery and format failures invalidate the measurement. Inspect the vectors and wrong-label counts, not only the median. The extension's keep decision is provisional.

Try one general change at a time. State the hypothesis and the previous result. Stop after at least two revisions if guide size falls by 20% with no loss against the baseline median, or after three revisions total. Stop on a broken harness. Do not tune on holdouts. Require fresh paired validation on a second model and different project before promoting anything. Leave review and integration to the operator.
