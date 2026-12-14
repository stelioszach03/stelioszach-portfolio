# SMT verifier

[Open the workspace](https://stelioszach.com/demos/smt-verify/) or follow the [local service instructions](../README.md). This demo uses a fixed grammar, a bounded Z3 endpoint and recordings of a separate study. There are no model calls.

- **Check an answer** sends a formal problem and one candidate to Z3. On a rejected assignment, a solution lookup tests infeasibility and then verifies the returned values separately. If a counterexample is already available, only the second check is needed. The resulting assignment need not be the closest repair.
- **Write rules** translates a controlled subset of English into integer bounds and linear comparisons in the browser. All lines must parse before submission. Review the equations first. A proof applies only to that translation. Limits are 8 bounded integers, 12 comparisons, 8 terms per comparison, magnitude 1,000 and 1,500 characters.
- **LLM study** compares six recorded runs of `linear-sat-0063`, chosen because the winning strategy changes across requested seeds. The expandable example of `linear-sat-0184` shows three parsed assignments from a single run. The examples illustrate behavior and cannot establish that feedback caused a change. The chart includes all 90 satisfiable task and seed pairs per strategy, including deadline stops.

## Reproduce the candidate audit

Use the Python environment from [requirements.txt](requirements.txt), the [study repository](https://github.com/stelioszach03/llm-smt-verifiable-reasoning), and its [public pilot archive](https://github.com/stelioszach03/llm-smt-verifiable-reasoning/releases/download/openrouter-pilot-v1/pilot1-final.tar.gz). From this directory, run the following with paths to your local copies.

```sh
python replay_pilot.py /path/to/pilot1-final.tar.gz /path/to/llm-smt-verifiable-reasoning --check
```

The script checks SHA-256 hashes for all three inputs. It streams the archive without extracting anything to disk. It verifies the full 50 × 3 × 5 episode grid, matches episode outcomes to the published table and reruns parsed candidates through the vendored verifier. The check fails on mismatches or unresolved results. Omit `--check` to print the aggregate counts, formal example inputs and selected typed moves in the embedded HTML payload. No provider responses, free-form model output, credentials or network access are needed by the UI.

### What the audit counts

- 739 completed and 11 stopped episodes. The audit of individual candidates covers completed episodes only. Stopped episodes stay in the study's success denominators.
- Of 3,143 evaluated answers, 2,324 had no typed candidate. We retain the recorded format failure without reparsing the original text. All 819 typed verdicts matched on replay. Those comprise 249 verified assignments, 299 verified infeasibility claims, 263 false claims of infeasibility and eight assignments violating constraints.
- Of 1,227 answers skipped after their batch had already succeeded, 1,139 were typed. A separate offline check certified 367 assignments and 720 infeasibility claims. These 1,087 redundant certificates add zero episode wins.

This checks consistency using the same verification family. It does not reproduce hosted generation, independently establish correctness of Z3 or validate general reasoning quality. See the [pilot report, controls and limitations](https://github.com/stelioszach03/llm-smt-verifiable-reasoning/tree/main/artifacts/openrouter-pilot-v1).
