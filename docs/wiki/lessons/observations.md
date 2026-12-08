---
title: lesson-observations
status: current
source: .agents/KNOWLEDGE.md
---

# Lesson observations

Candidates derived from run evidence. A candidate is a rule only after the user approved it (`agent.sh lessons promote`).

- lc-43d1174f | kind=REVIEW_RULES:concurrency | run=GH-60 | source=gate:GH-60/006-REVIEW_RULES#REVIEW_RULES-1@7a52a5bafbcfb5f69ef7b5d8554552c4d88c5b66c476db39228161d3bbef6918 | status=candidate | A timeout on a spawned test runner must kill its whole process group (detached: true, kill of the negative pid), or the test-file process outlives the runner
- lc-2c443d2b | kind=REVIEW_TESTS:tests | run=GH-60 | source=gate:GH-60/004-REVIEW_TESTS#REVIEW_TESTS-1@f464c8c6b73cf2b6aaadfe40bafccd1cc2014443326fd9bab869827303733730 | status=candidate | Bound a fail-fast test with the timeout option of that test instead of a Date.now stopwatch in its body
- lc-de12e064 | kind=REVIEW_TESTS:tests | run=GH-52 | source=gate:GH-52/006-REVIEW_TESTS#REVIEW_TESTS-1@bf974bd341f847034509b904aa57c2b820f4fa30774430e96ad91eed9b35a662 | status=candidate | A browser test of line wrapping must read the rendered innerText or line boxes, not textContent, which keeps line feeds whatever white-space is
- lc-d66d4c64 | kind=SECRETS:- | run=GH-49 | source=gate:GH-49/001-SECRETS#SECRETS-1@0f96db89d9c17dcebf6c95ba390d3b6ab49ff898bba6c4774f010179d5a30367 | status=candidate | A fake token in a test is a plain value such as test-token-not-a-secret, never a string shaped like a real token prefix (ghs_, ghp_)
- lc-767c0774 | kind=REVIEW_RULES:rules | run=GH-49 | source=gate:GH-49/008-REVIEW_RULES#REVIEW_RULES-1@0f66c49e2483870ffbdd2dd90eb3edb9a4a897935ca964d6c944ac7da392e90f | status=candidate | A job that edits a pull request it may have to repair on rerun identifies its target by a full machine-readable marker in the body, never by a shortened title
- lc-3b11f58f | kind=REVIEW_TESTS:tests | run=GH-49 | source=gate:GH-49/019-REVIEW_TESTS#REVIEW_TESTS-1@7614615b4ffbd576025228d15cb4e14a4da11ebcf0d3356c15a7f2ad156428c3 | status=promoted | A test asserts on data it recorded itself, never on a module-level array other tests fill, so it passes when run alone
- lc-897dd13c | kind=REVIEW_PLAN:plan | run=GH-49 | source=gate:GH-49/003-REVIEW_PLAN#REVIEW_PLAN-1@0ff44b9fde1b0e2bd5df0dbb760ebc1d91dfe51c70af16b56bba8994e940ba9a | status=candidate | When a log is cut to its last lines for a report, rank or filter the informative lines first and cut afterwards, or trailing noise pushes out the failing line
- lc-24bfed9b | kind=VERIFY:- | run=GH-72 | source=gate:GH-72/003-VERIFY#VERIFY-1@391c47a1863c54426174d442d1ea4c1d06130c24bf23dd9b4271ac6d60ede2b6 | status=candidate | When a doc task supersedes a decision, grep for the decision's effect wording (e.g. 'blocking the merge'), not only its keywords (ruleset, required check), before naming the lines to change.
- lc-9ebab04e | kind=QA:- | run=GH-72 | source=gate:GH-72/002-QA#QA-1@8caf88e981fc28481f36f459353855a000d009e440db7cc987a48c6bc09084be | status=candidate | A QA scenario must not expect edits that an acceptance criterion forbids (here: markers on ADR lines AC-3 keeps unchanged); check each scenario against every 'changes no other text' criterion before freeze.
- lc-78da2423 | kind=REVIEW_TESTS:tests | run=T-1 | source=gate:T-1/025-REVIEW_TESTS#REVIEW_TESTS-4@2fc6e6a8f68d463ab81309f9f60f7f8b8dcebf8b05d7ed6fc4b911bd1d09d8b3 | status=candidate | A validator test must feed whole, checksum-correct inputs that differ in one fact each; corrupting bytes only exercises the checksum and leaves every other check hollow
- lc-18bfbd3f | kind=REVIEW_TESTS:tests | run=T-1 | source=gate:T-1/038-REVIEW_TESTS#REVIEW_TESTS-2@592597423c3e9a98e0cb78a5c8b858a578b7d5e4902785e199ecd069da1aaa8b | status=candidate | Pin every limit from both sides: one case just over the limit that is refused and one case exactly at the limit that is accepted
- lc-9423f8c9 | kind=REVIEW_TESTS:tests | run=T-1 | source=gate:T-1/045-REVIEW_TESTS#REVIEW_TESTS-2@10fc834ecbd4cb5ee91ce096cb9030154f96ad04fabce28c9e0b55ec25daea9e | status=candidate | Before submitting a guard or validator, run a whole-unit operator mutation sweep yourself; fixing only the survivors a reviewer named costs one review round per unit
- lc-c850fae6 | kind=QA:- | run=T-1 | source=gate:T-1/003-QA#QA-1@7177268ab9e0630b8fafd63bc083b1b19c8f880c3739d274aa38c36eb925a829 | status=candidate | A build cache must validate the whole cached file (structure and checksums), not only its header, or a truncated entry ships
