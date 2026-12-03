---
title: shortcut-debt
status: current
source: .agents/KNOWLEDGE.md
---

# Shortcut debt

Written by `agent.sh debt page` from the `shortcut: <limit>, <when to improve>` comments in the code; never edit it by hand. A removed shortcut drops off the page.

| Where | Limit | Improve when |
|---|---|---|
| `scripts/sync.mjs:39` | fixed limits for the API and git calls | make them configurable when a real run needs more (the first real run is observed in TASK-062). |
| `src/lib/meta.ts:80` | a lead with no space inside the room keeps the hard cut | improve when a lead is one long word |
