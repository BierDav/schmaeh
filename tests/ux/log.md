# UX log

Newest at the bottom. Cost is the sum over the ten tasks, lower is better. See README.md for the rules.

## Setup

- **Once per cause, not once per message.** "+10 each time" could mean ten times 10 for ten "Saved draft" toasts. I count a
  cause once per task. Counting every toast would make the old UI look worse and the goal easier.
- **Task 4 needs typed texts.** Accepting ten AI suggestions would be cheaper but would be a different task.
- **Failed agent.** The sample data makes the AI service answer 503 during a real agent run, instead of writing a "failed" row.
  What the UI then says about it is part of what is measured. The old version calls that agent "Completed".
- **300 missing texts** are the Viennese of Hofladen; the same project's German is complete but for one text, so one project shows
  both situations.
- GitHub is faked as well: the app server runs with a preload that keeps every request on this machine.
- Reviewers run as T3 delegates, as the owner's global instructions ask, and drive the app through `drive.ts` without seeing code.

## Baseline (commit e412a37)

| Task | Cost | Why |
| --- | --- | --- |
| 1 New user | 23 | nine clicks; saving a language starts AI silently |
| 2 What needs attention | 19 | every project has to be opened; "No connected repositories yet" while loading |
| 3 Wrong text | 50 | search ignores translations |
| 4 Ten by keyboard | 55 | 22 presses to get to the first text; "Saved draft" for texts that are live |
| 5 Check on AI | 50 | nothing records who wrote a text or when |
| 6 New dialect | 20 | wants a language tag; starts AI silently |
| 7 Failed agent | 22 | "Completed" with 40 failed; the cause is in a log |
| 8 Switch project | 43 | "no translatable messages" after switching; the half-typed text is gone |
| 9 Same place | 50 | no addresses |
| 10 Recover | 62 | text lost, language removed without asking, still listed afterwards, must be typed in again |
| **Total** | **394** | goal: at most 197, nothing at 50 |

All suspected problems from the brief that the tasks touch are confirmed. Found on top of them:

- A removed language stays in the list with its tag as the name, because its texts are still there. Only its instructions and
  glossary are lost, which is the part that can't be recovered.
- An agent whose every request failed is stored as "completed", and the project's last run as "ok".
- A plain "Sync from Git" of changed texts leaves the new release without any translation until an agent runs: the app shows English
  although nothing is wrong. Nothing says so.
- "100 % translated" next to "1 missing".
- An agent that was running when the server restarted stays "running" for good, and blocks the schedule.
