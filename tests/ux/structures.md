# Three structures

Sketched before building anything. Costs are estimates by the rules in README.md; the old UI costs 394.
The use cases are numbered as in use-cases.md, the tasks as in README.md.

## A. The queue

Everything that needs a decision, from all projects, is one list, most urgent first. You take the top item, decide,
and the next one comes. Projects and languages are only filters on the queue. There is no project page; what is not in
the queue is found by search.

```
┌ Schmäh ───────────────────────────── search ┐
│ 349 open   [all] [Hofladen] [Werkstatt] …   │
│ ▸ Werkstatt   AI did not answer      Retry  │
│ ▸ Hofladen    “Verwenden Sie den …”  Decide │
│ ▸ Hofladen    “Öffnen” for Open      Decide │
│ ▸ Hofladen    300 missing            Assign │
└─────────────────────────────────────────────┘
```

| Use case | How it goes |
| --- | --- |
| 1 developer | Best case: open, empty the queue, leave. |
| 2 wrong sentence | Search in the header. |
| 3 native speaker | Gets the queue filtered to their language, but mixed with things that are not theirs (Git, retries). |
| 4 voice | Doesn't fit. A voice is not a decision that waits; it needs a settings page outside the structure. |
| 5 broken | Top of the queue. |
| 6 new user | An empty queue says nothing. Needs its own start. |
| 7 checking AI | Filter "AI, since yesterday". |
| 8 by hand | Missing texts one after the other. No sense of a feature being finished. |

Tasks: 1: 8, 2: 1, 3: 5, 4: 24, 5: 9, 6: 14, 7: 3, 8: 12, 9: 5, 10: 12. **About 93.**

## B. The shop window

You don't look at texts, you look at the app. Schmäh rebuilds each part of the app as a sketch from what it knows (which
texts belong together, what is a title, a button, an error) and you walk through it like a visitor. Tap a sentence to change it.
What needs attention is marked in the window. There is no list of texts at all, and no translation tool works like this.

```
┌ Hofladen ▾  Austrian German ▾ ──────────────┐
│ ┌ Home ───┐ ┌ Basket ──┐ ┌ Checkout ┐       │
│ │ Guten … │ │ Dein Korb│ │ Gleich … │  …    │
│ │ [Laden] │ │ ist leer │ │ ●Gutsch… │       │
│ └─────────┘ └──────────┘ └──────────┘       │
└─────────────────────────────────────────────┘
```

| Use case | How it goes |
| --- | --- |
| 1 developer | Has to walk past every window to find the marks; several projects mean several walks. |
| 2 wrong sentence | Very good if you know where you saw it, search otherwise. |
| 3 native speaker | Best case: no keys, no English needed, real surroundings. |
| 4 voice | Very good: the same window in the old and the new voice. |
| 5 broken | No place for it; a banner over the window. |
| 6 new user | Lovely first impression once there are texts, nothing before. |
| 7 checking AI | Marks are scattered over many windows. |
| 8 by hand | Tapping from hole to hole is slow, and by keyboard worse. |

Risk: the sketch is a guess. With 2,000 texts, or keys without structure, it is wrong often and there is nothing to fall back to.
Tasks: 1: 8, 2: 6, 3: 6, 4: 38, 5: 20, 6: 12, 7: 9, 8: 14, 9: 5, 10: 12. **About 130.**

## C. The report

Schmäh behaves like a colleague who did the work overnight. It opens with a report over all projects, in sentences:
what broke, what it is unsure about and why, what is still missing, and what is fine. Each sentence ends in the one thing you can
do about it. What needs judgement becomes a **round**: a handful of texts, one at a time, each shown in a sketch of its place, one
question. On every page there is one field that asks "What did you see?" and takes the sentence as it appeared in the app.

Behind the report are places, for people who come with a purpose: a project has languages, a language has its texts (grouped by
the part of the app) and its voice.

```
┌ Schmäh ─────┬──────────────────────────────────────────────┐
│ What did    │ Three things need you                        │
│ you see?    │                                              │
│             │ Werkstatt  was not translated: the AI        │
│ Today    3  │            service did not answer.  Try again│
│ Hofladen    │ Hofladen   AI wrote 71 texts. 7 are worth a  │
│  Austrian 7 │            look: “Verwenden Sie den …”  Look │
│  Viennese   │ Viennese   300 texts missing …      Let AI   │
│ Werkstatt   │                                              │
│ Gipfelbuch  │ Everything else is fine                      │
└─────────────┴──────────────────────────────────────────────┘
```

| Use case | How it goes |
| --- | --- |
| 1 developer | Reads three sentences, presses two buttons. |
| 2 wrong sentence | The field is on every page and searches every project. |
| 3 native speaker | A round: one text, its place, "Sounds right" or "Change it". A link leads straight into it. |
| 4 voice | A page per language, with real texts before and after. |
| 5 broken | First sentence of the report, with the cause and the button. |
| 6 new user | The report has nothing to say, so it asks which app to start with. |
| 7 checking AI | A round over what AI wrote and nobody has looked at. |
| 8 by hand | The same round over missing texts, with the cursor already in the field. |

Risk: three kinds of screen (report, round, place) can feel like three apps; sentences are slower to scan than a table when there are
twenty projects.
Tasks: 1: 6, 2: 0, 3: 5, 4: 24, 5: 8, 6: 11, 7: 3, 8: 10, 9: 5, 10: 11. **About 83.**

## The case against each

One fresh subagent per structure argued against it. What hit:

- **A** counts a dead service, a single judgement and 300 missing texts as if they were alike ("349 open" is "87 % done" again); mixes
  judging with repairs, so the native speaker meets Git errors; voice, first start and settings fall outside it.
- **B** invents evidence and then asks people to judge by it; when the guess fails nothing is left; every visit looks like the first; twelve
  projects mean 24 walks to learn whether anything needs you.
- **C** says "everything else is fine" although AI wrote 64 texts nobody has read; nothing can be set aside, so by the fiftieth visit the
  report is wallpaper; one AI outage produces twelve identical sentences; on the phone the search field has no place; the sketch can be wrong.

## Decision: C, with what the critics found

C answers seven of the eight situations with its first screen or one step from it. A fails three of them, and B fails the most frequent one.
B's window is the best idea of the three, but as the *surroundings of one text*, not as the way through the app. So the sketch goes into C.

Changed because of the critique:
- The report never says "fine". It says how many texts AI wrote that nobody has read.
- Anything can be set aside. It comes back when it changes.
- The same cause is one sentence, however many projects it hits.
- "What did you see?" stands on top of the report on the phone, and as an icon everywhere else.
- The sketch is labelled as a guess, and falls back to the neighbouring texts as a plain list when the keys say too little.
- Missing texts offer both ways: let AI write them, or write them yourself.
- The voice preview shows neighbouring texts of a real part of the app, not isolated sentences.
