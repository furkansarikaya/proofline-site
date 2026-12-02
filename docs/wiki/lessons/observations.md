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
