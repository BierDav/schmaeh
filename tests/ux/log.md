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

## Structure

Three were sketched, walked through and argued against, see structures.md. **Chosen: C, the report**, with the sketch from B and a way to set
things aside. Estimated cost about 83.

### Baseline review, reviewer a2

Real use 4, Navigation 3, Flow 4.5, Trust 3, Looks 6, Coherence 5 (average 4.25). Main reasons: nothing says what is live, no
undo or history, a run that failed on every text is shown as completed, "Save language" starts an AI run over 368 texts, every
screen has the same address, no start page for all projects, search ignores translated text, texts typed but not saved are lost,
switching the project shows an empty list. Not to be lost: ⌘↵ saves and moves on, the check for values, instructions and glossary
per dialect, live progress with cancel, AI runs that leave texts by people alone, one-click sync, the logo and the calm palette.

### Baseline review, reviewer a1

Real use 3.5, Navigation 3, Flow 4.5, Trust 2, Looks 6, Coherence 4.5. Same reasons as a2, plus: a cancelled run still publishes and
says so only in its log, the start screen opened on an empty project, the Agents tab lists the runs of the project before.

**Baseline review score:** Real use 3.75, Navigation 3, Flow 4.5, Trust 2.5, Looks 6, Coherence 4.75. Average 4.08.

### Baseline measured again

The sample said "Dein Korb ist unbefüllt" where task 3 looks for "Dein Warenkorb ist unbefüllt": the fake AI applied the glossary
to its own slips. Fixed, and measured again: total 394, every task as before (task 3 was impossible either way). The harness now
waits for requests other than the event stream; that changes how long a run takes, not what it counts. Tasks, scoring and goal
are frozen from here on: **cost 394, review 4.08, goal ≤ 197 and an average of at least 8 in every category**.

## The new structure, first version

Structure C, "The report", built from scratch: Today, texts by what they say, rounds of one text at a time, voices with a preview,
and an address for every place. While scripting the tasks it turned out that somebody who does not know `{{ count }}` could not
type a value; now they type what they see ("12,50 €") and Schmäh puts the placeholder there.

| Task | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | Total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Old | 23 | 19 | 50 | 55 | 50 | 20 | 22 | 43 | 50 | 62 | 394 |
| New | 5 | 0 | 5 | 25 | 8 | 12 | 1 | 13 | 7 | 13 | 89 |

### Full review 1, reviewer c2

Real use 8.5, Navigation 8.5, Flow 8, **Trust 6.5**, Looks 8.5, Coherence 8.5. Trust: "This is live" on texts of a run that has not finished, a
stopped rewrite says nothing about what is live and can't be continued, unsaved voice changes are lost, counts and times differ
between screens. Flow: ⌘↵ does nothing after picking a suggestion in a round, focus stays in the field when judging. 17 bugs
listed, all reproduced or explained below.

### Full review 1, reviewer c1

Real use 8, Navigation 8, Flow 7.5, Trust 7, Looks 8, Coherence 8.5. Same trust and keyboard reasons as c2, plus: "Mark all as read" also cleared
the texts worth a look, the sketch could leave out the very text it is about, voices and removed languages are missing from "Lately", the menu
does not show failures, the English texts of a new app can't be read.

**Full review 1:** Real use 8.25, Navigation 8.25, Flow 7.75, Trust 6.75, Looks 8.25, Coherence 8.5. Average 7.96, cost 89. Not reached: Flow and Trust
are below 8, and a single 6.5.

### Full review 2, reviewer d1 (state after round 3)

Real use 8.5, Navigation 8.5, Flow 8, Trust 8, Looks 8, Coherence 8. Below 9 because: a rewrite of 298 texts offers no Undo afterwards, a voice taken back
leaves AI's texts in the undone voice without saying so, no key goes back in a round, all items on Today look alike, Voice looks like a settings form, the
header jumps between Texts and Voice.
Blind comparison of old and new: prefers the new one (sure 5 of 5). The old one does better: voice instructions and progress of each language on the
app's page, one-tap switching between languages, a fixed header, a page of its own for AI runs.

### Full review 2, reviewer d2 (state after round 3)

Real use 8, Navigation 8, Flow 8, **Trust 7.5**, Looks 8, Coherence 8. Trust: "Sounds right" can't be taken back, a rewrite can't either, added languages
stay under "You were writing", the message about AI stays after AI has finished. Real use: the voice trial compares a missing text with English and not with
the old voice, "means more than one thing" does not say what. Looks: red for failures and for "please look", messages cover the search.

**Full review 2:** Real use 8.25, Navigation 8.25, Flow 8, **Trust 7.75**, Looks 8, Coherence 8. Average 8.04, cost 89. Not reached: Trust is below 8.

The reviewers get the titles of the last commits from their tool, although nothing points them there, and d2 mentions one about the fake AI. From now on
the titles say nothing about reviews or scores.

Blind comparison of old and new, d2: prefers the new one (sure 5 of 5). The old one does better: the voice of each language and its progress on the app's
page, fixed tabs, a page of its own for AI runs, several texts editable at once.

### Full review 3, reviewer e1 (state after round 6)

Real use 8.5, Navigation 8.5, Flow 8, Trust 8, Looks 8, Coherence 8.5. Trust: earlier wordings cannot be used again, a discarded draft is gone, and the
question before taking a run back names neither language nor number. Flow: messages cover the controls of a round on the phone, skipping while typing needs
Esc. Looks: Today is a long stack of equal blocks.
Blind comparison of old and new: prefers the new one (sure 5 of 5). The old one does better: tone and progress of every language on the app's page (round 7
changes that), tabs that are always there, every field open for editing many texts in a row.

### Full review 3, reviewer e2 (state after round 6)

Real use 8.5, Navigation 8.5, Flow 8.5, Trust 7.5, Looks 8.5, Coherence 9. Trust: a rewrite that changes nothing makes texts unread again, "Fetch new texts
and translate" does not say how much goes live, a disconnected app leaves no trace.
Blind comparison of old and new: prefers the new one (sure 5 of 5). The old one does better: all languages near the top of the app's page, "Translate
remaining (1)" says how much, open fields side by side, a page of its own for AI runs.

**Full review 3:** Real use 8.5, Navigation 8.5, Flow 8.25, **Trust 7.75**, Looks 8.25, Coherence 8.75. Average 8.33, cost 89. Not reached: Trust is below 8.

## Rounds

| Round | Cause | Change | Cost | Result |
| --- | --- | --- | --- | --- |
| 1 | Trust 6.5: what the UI says about AI runs is not always true. | Each text says whether it is live, waiting or not live; a run says what it rewrote, carried over and missed; a stopped rewrite goes on where it stopped; Stop is in the message that says AI started. | 89 → 89 | kept |
| 2 | Flow 8: the field shows code (`{{ amount }}`, `#`), and which key does what depends on where the focus is. | The field shows samples like the app does and turns them back into values when saving. The same keys work in lists and rounds, wherever the focus is; "?" shows all of them. | 89 → 89 | kept |
| 3 | Trust 6.5: changes to a voice are lost on leaving the page, and the preview shows similar texts, some of them by people, which AI never rewrites. | Unsaved voices and half-described languages stay in the browser and are listed under "You were writing". The preview asks AI for 12 varied texts, leaves out those by people, shows the ones that change first and says when none would. | 89 → 89 | kept |
| 4 | Flow 7.75: in a round, a long sketch pushes the buttons and the other wordings below the fold on a desktop. | On wide screens the sketch is on the left and the question on the right; in lists the buttons stay in sight. | 89 → 89 | kept, blind pair: new one preferred (sure 4 of 5) |
| 5 | The same blind reviewer: the panel around the sketch is mostly empty and not level with the text beside it. | The panel fits its content and starts on the same line as the question. | 89 → 89 | kept, blind pair: new one preferred (sure 4 of 5) |
| 6 | Looks, both reviewers of review 1: Settings and Account are plain forms next to the rest, and show every technical field all the time. | What is set is said in a sentence with the choices in it; the fields for another source, another AI service and tokens open on request. | 89 → 89 | kept, blind pair: new one preferred (sure 4 of 5) |
| 7 | An app's page repeats Today's large items and pushes its languages below the fold; three reviewers missed the voice and the progress of each language there. | The page is a list of its languages: how each sounds, how far it is, what is worth a look, and the one or two things to do about it. | 89 → 89 | kept, blind pair: new one preferred (sure 4 of 5) |
| 8 | Red means both "failed" and "worth a look", so a routine check looks as serious as a failure. | Yellow is worth a look, red has failed, green is live. | 89 → 89 | kept, blind pair: new one preferred (sure 4 of 5) |
| 9 | The voice page is a form that opens with an empty box, although people come because of how the app's sentences sound. | It opens with sentences of the app; what AI is told stands beside them, the trial comes before saving, and name and fallback are one plain sentence each. | 89 → 89 | kept, blind pair: new one preferred (sure 4 of 5) |
| 10 | Today gives a missing language the same large item as a failure, so four things shout equally. | Failures and texts worth a look stay large, the rest becomes one compact row each under "Also open". | 89 → 89 | reverted, blind pair: the old one preferred (sure 3 of 5) |
| 11 | Flow and Looks, f1: on a small laptop the sketch pushes the writing field under the save button; in a round on the phone "Sounds right" sits elsewhere for every text. | On low screens and in rounds on the phone the sketch shows only the neighbours of the text; in rounds on the phone the buttons are fixed at the bottom. | 89 → 89 | kept, blind pair: new one preferred (sure 4 of 5) |
| 12 | The reviewer of round 10: on Today, "Go through them" lies below the first screen, and four equally heavy buttons shout at once. | Two samples instead of three and a shorter failure text, so both urgent things fit on the first screen; solid buttons only for what is wrong. | 89 → 89 | kept, blind pair: new one preferred (sure 4 of 5) |

The fake AI made its slips in every batch of more than 6 texts, so also in the preview of a voice that rules them out. Now it makes them only
in batches from one part of the app, which is what a run sends. What the seed writes, and so every start state, is the same as for the baseline.

Bugs from review 1 fixed on the way, without a round of their own: messages covered the main buttons (now at the top), "Not now" had no
way back and still counted in the menu, an address with an unknown language stayed empty, "days" got a weekday as its sample. From c1, fixed the same way:
"Mark as read" leaves the texts worth a look alone, the sketch always has its text, "Lately" lists voices and removed languages with a way back, the menu
marks failures and missing texts, saving in the full list stays on the text, the first translation of a text can be taken out again, a warning goes away
once the typed text settles it, and the app's own texts have a page.

From the blind pairs, fixed without a round: a key is only shown while pressing it does something (round 5), and the settings say in plain sight that
AI could write what is missing and that this goes live at once (round 6).

Bugs from review 2 (d1), fixed without a round: runs of AI can be taken back, also when they wrote texts for the first time, and say how many texts came
out differently; taking back a voice says which texts still have the other one; every miss of a glossary word is found, also near misses; an added language
no longer stays as a draft; the message about a run goes away with the run; "last fetched" and "texts changed" are told apart; search ranks by how many
words match and takes "ue" for "ü"; ← goes back in a round and Esc leaves it; the menu shows how much is missing; Texts and Voice have the same header. A changed voice also
looks at AI's texts again, so that the reasons for a second look always come from the voice as it is now.

Bugs from review 2 (d2), fixed without a round: approving a text says so and can be taken back, also later; ⌘Z takes back the last thing; ⌥W and ⌥1–4 work
while typing; the voice trial compares the old voice with the new one also where a text is missing; a word with two meanings names both; samples fit
("summit" was taken for a sum); line breaks at the end are not saved; "Mark as read" clears the list; taking a voice back stops its rewrite; choosing a
text is a step that Back takes back; messages appear in the free corner at the bottom left; the filters fit on one line; the phone list says what the
dots mean; the log of a run reads like the rest.

From the blind pair of round 7, fixed without a round: a failure starts with a mark and a headline and says the rest in normal colour; "Add a language" sits in the
heading of the languages; a finished language has a button to open its texts; the counts say what they count ("70 of them not read yet"). From the pair of
round 8: Today's number is red while something has failed, the note around a reason is quieter, items worth a look have the yellow dot on Today too, and
the list of texts worth a look gives the reason instead of repeating that they are. From the pair of round 9: a trial also shows texts that would stay as they
are, says once what the grey lines are, and the sentence about missing texts says what people see instead of "based on".

Task 6 found its save button through `.voice-form`, which no longer contains it since round 9; it now looks in the whole form. Steps and cost are the same.

Bugs from review 3, fixed without a round. AI and trust: words AI writes again unchanged stay read, a text knows in which voice it was written (so taking a
voice back leaves nothing "in the old voice"), the page of an app says how many texts AI will write and which language comes next, the question before
taking a run back names language and number, every earlier wording can be used again, discarded drafts come back with Undo. Apps: a disconnected app stays
in "Lately", at its address and in the list of repositories, and comes back with one click. Voice: the trial shows what saving would write, words that are
new in the list first, and marks what would still look odd; two languages cannot stand in for each other. Rounds: ⌥↓ and ⌥↑ work while typing, taking
something back leads to its text, the end has a face, Enter goes on, and the skipped ones can follow at once. Messages sit in the menu's column on desktop
and under the header on the phone. Also: "Ihr habt" is no longer taken for formal, a lost connection is said in plain words, the interface's language
applies to the names of languages, English texts open in a language of one's choice, Account and Connect lost their loose ends.

Skipping quickly through a round asked AI for wordings of every text on the way, and those slow requests held up everything else, even saving. They now start
only when somebody stays on a text.

The fake AI got more dialect words for voices that ask for thick dialect, so that a trial shows a difference like a real model would. The seed does not use
such a voice, so every start state is the same.

The reviewer of round 10 found that the smaller rows hid two of the "4 things" the headline counts, and that a failure and a check are already marked apart. What they
missed in both: "Go through them" lies below the first screen, and four equally heavy buttons. Kept from the attempt, as bug fixes: the quotation marks around an
app's texts follow the language of the interface. Also fixed: leaving a round with a half-typed text says that it is kept, and where.

## Full review 4 (after round 9)

Reviewer f1: Real use 8, Navigation 8.5, Flow 8.5, Trust 7.5, Looks 8, Coherence 8.5. Shown the old and the new app without knowing which is which, f1 prefers the new
one (sure 5 of 5).

Bugs from f1, fixed without a round. A connection that fails is no longer remembered as a disconnected app (round 9's "bring it back" did that, and hid the error). "Fetch
new texts" follows the setting: AI writes only where the settings let it, and what did not change is carried over either way. A run that was taken back says so. A
changed voice also looks at people's texts and asks about those that fitted before and no longer do. `Say "Sie", never "du"` was read as a voice that says du. Known failures are
said in the same words in messages and on pages. The save button shows the key that works at the moment. Also: one look for the chosen place in the menu, readable in the
dark; the search and the filters use the width of the phone; well-known dialects have a name in both languages; a warning that the typed text settles keeps its place.

Decision: a *scheduled* fetch for an app whose settings leave missing texts to people carries nothing over, so the app's next version starts in English until somebody fetches by hand.
That was so before the redesign. Carrying over would change when translations go live, which has to stay as it is, so the settings now say it and the pull request asks the owner.

From the pair of round 11, fixed without a round: more air between the lines of the short sketch, the short sketch also on the phone, no empty line under the field on small screens, the tick of a settled warning on
the same line. From the pair of round 12: "Write them yourself" steps back behind "Let AI write them", and a failure says what people see in the meantime.

Review 4, second reviewer (f2, on the same state as f1, after round 9): Real use 8.5, Navigation 8.5, Flow 8, Trust 7.5, Looks 8, Coherence 8.5. Shown both apps blind, f2 prefers the new one (sure 5 of 5).

| Full review | Real use | Navigation | Flow | Trust | Looks | Coherence | All |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Baseline | 3.75 | 3 | 4.5 | 2.5 | 6 | 4.75 | 4.08 |
| 3 (after round 6) | 8.5 | 8.5 | 8.25 | 7.75 | 8.25 | 8.75 | 8.33 |
| 4 (after round 9) | 8.25 | 8.5 | 8.25 | 7.5 | 8 | 8.5 | 8.17 |
| 5 (after round 12) | 8.75 | 8.75 | 8.75 | 8.5 | 8.5 | 8.75 | 8.67 |

Goal not reached: Trust. Both name the same cause, the failed connection that was remembered as a disconnected app, which round 9's bug fixes had brought in. This is the first full review without an improvement.

Bugs from f2, fixed without a round: search takes "unbefullt" and "Erdapfel" for the words with umlauts; a round counts what was dealt with, also after going back; the keys that save do nothing on an
empty field; Today's examples are the first texts of the round and stay the same; "Stop" stands where a language says that AI is writing; Escape closes a menu wherever the focus is; the trial
of a voice says what is odd about texts that stay, too; on the phone, messages in a round sit above the buttons and no longer cover the text, and never the open menu; "Not read" is a dot that the filters explain;
the two meanings of a word and the usual parts of an app are in the language of the interface.

## Full review 5 (after round 12)

Reviewer g1: Real use 8.5, Navigation 8.5, Flow 9, Trust 8.5, Looks 8.5, Coherence 9. Shown both apps blind, g1 prefers the new one (sure 5 of 5).

Bugs from g1, fixed without a round: a value next to the same word showed the developer's name for it ("product"); a fetch that finds nothing new says so, and a commit that left the texts alone is no longer
reported as a change; the list behind a red "!" says what failed and has "Try again"; messages on the phone are at the bottom everywhere; an unsaved voice has the language's name in the language of the interface; buttons have no
gaps where a key was; the settings say in one plain sentence each when a new version gets its translations and when AI's texts go live. Not found again: a search field that once stood 28 px further right.

Reviewer g2 (same state): Real use 9, Navigation 9, Flow 8.5, Trust 8.5, Looks 8.5, Coherence 8.5.

Bugs from g2, fixed without a round: search calls a language what every other page calls it; the end of a round counts only what is really left and has the right plural; searching in a language no longer matches
parts of the developers' keys; a changed voice says that *at least* so many texts no longer fit, because a simple check cannot find all; a trial says that it shows examples of what stays; a voice that was
taken back is no longer listed as another change; the list says where a half-typed text is kept, like the round; on the phone the buttons of a text are at the bottom, as in a round; the choice on the English
page has its own name for screen readers.

Shown both apps, g2 prefers the new one, too (sure 5 of 5).

## Stopped after round 12: the goal is reached

All from full review 5: the ten tasks cost 89 (at most 197 were allowed) and every task can be done; every category averages between 8.5 and 8.75 (at least 8); the lowest single score is 8.5 (at least 7); both
reviewers prefer the new app.

What these numbers do not say:
- The reviewers were AI agents, two new ones for each review. No person has tried the app yet.
- In the comparison of the old and the new app nobody told them which is which, but both had just used the new one and recognised it.
- The bugs from review 5 were fixed after it, so the final state is a little newer than the reviewed one. The tasks were run again on it: 89.

Reverted: round 10. All other rounds were kept.


## After the goal: what the owner found

The first person to use the app was its owner, with twenty apps and up to forty languages in mind. Nothing here was scored by reviewers again.

- **The scheduled fetch** now carries over what did not change also where AI is turned off, as decided by the owner. A new version of an app no longer starts in English there.
- **The menu** listed every app with its languages below it, and only the sign of an app could be clicked, not its row. With twenty apps it ran off the screen. It now shows the level the page is on: all
  apps, or one app. It took four attempts:
  1. "Today" and "All apps" stayed on top and an app slid in from the side below them. The way back, the name of the app and its pages were three kinds of rows right below each other, and the way back looked
     like a page. The app somebody pressed left to the left while its name came in from the right.
  2. Other apps with such a menu do two things better. [Dub](https://github.com/dubinc/dub/blob/main/apps/web/ui/layout/sidebar/sidebar-nav.tsx) makes the title of an area and the way out of it one
     element, with only pages below it. [Material](https://github.com/material-components/material-components-android/blob/master/docs/theming/Motion.md) lets the pressed item become the view it opens.
  3. So both levels were built alike, pages first and then one section with its list, and only an app has a heading, which is also the way out. Its sign travelled from its row to the heading and back.
  4. The owner found that a menu built like this explains itself without an animation. The menu now changes at once.
  5. The heading moved into the first line, as the owner asked: in an app, "Schmäh" makes room for "/", the icon and the name of the app. The logo leads out, and the name opens the list of the other apps.

  Inside an app, "Today" is behind the logo.
- **App icons** replace the street signs, which were the look of the redesign until then. An icon is known sooner than a name, and the signs were loud where many of them stood below each other. The idea of
  [T3 Code](https://github.com/pingdotgg/t3code) serves here, too: look in the usual places of the repository, and let people choose another image by its path. Apps without one show their first letter.
- **Search** is a button below the logo and opens a palette over the page. It took over from the field in the bar on top, from "Find a language" in the menu, and lists the images for the icon. Without anything
  typed it offers where somebody was, so ⌘K and Enter go back and forth between two languages. A button beside each plus opens it on the apps, or the languages of the app, alone.
- **The account** is at the bottom of the menu. With the search gone, too, the bar on top was empty, so only the phone still has it.
- **All apps** is a page of its own, with what each app speaks and how it is doing. At first, "All apps" only changed the menu and left the page as it was, which was confusing: the menu says where the page is, so both have to move.
- **Back** is in a quiet line of its own above the title and names where it leads. Before, the way back was the app's sign, which does not look like one. In between it was a button in front of the title, which people then read before the title,
  and then a button in the bar on top. The phone has it in that bar, in place of the logo. It says "Overview", since the menu has the name of the app.
- **Scrollbars** were the system's, with a light track through the dark menu. One thumb of our own (`src/scrollbar.tsx`) now serves whatever is under the pointer or has just moved. It takes no room, can be
  dragged, and leaves the scrolling to the browser. Touch screens keep the browser's. The screenshots never showed the problem, because the test browser hides scrollbars.
- **An app with more than eight languages** shows those with something to do first, one or two lines each, and the finished ones as names: 1,680 px instead of 7,230 px for forty languages.
- **Today** names an app once when more than three of its languages miss texts or have unread ones, instead of once per language, and no longer lists all languages of every finished app.

`--many` seeds a workspace of that size for `demo.ts reseed` and `shots.ts`; the sample of the reviews had four apps, so nobody could have seen this.

| Task | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | Total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Round 12 | 5 | 0 | 5 | 25 | 8 | 12 | 1 | 13 | 7 | 13 | 89 |
| Menu with levels | 5 | 0 | 5 | 25 | 8 | 12 | 1 | 23 | 7 | 17 | 103 |
| Icons and palette | 5 | 0 | 7 | 26 | 8 | 12 | 1 | 23 | 9 | 17 | 108 |

The menu with one level costs more where somebody switches between apps by mouse (tasks 8 and 10), which was one click with four apps. ⌘K and the name of an app is the short way.
The palette costs 1 or 2 more than a field that is always there (tasks 3, 4 and 9): it has to be opened, and it counts as a screen.

## Presets, and a voice tried on whole screens

Adding a language now starts from a preset, and the second step tries it on the app. That step listed single texts, old below new. The owner liked the sketch in the editor, which shows a text among its neighbours, and wanted it here.

- **Whole screens** fill the same 12 texts AI writes for a trial. A dialog has its title, message and buttons, so one can judge them together. Texts by people keep their wording, as in a real run.
- **The list** below the sketch said everything twice and made the panel three screens long on a desktop. Selecting a text in the sketch now shows its other wordings, and the list is folded away.
- **"Before"** was wrong for a language that does not exist yet. The switch names what it compares with: the language it falls back to, and the original.
- **German** broke the names in that switch in the middle of a word. The screenshots are in English, so nobody saw it at first.

| Task | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | Total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Presets and screens | 5 | 0 | 7 | 26 | 8 | 14 | 1 | 23 | 9 | 17 | 110 |

Task 6 costs 2 more than before: it includes a search for the preset and a second screen.
