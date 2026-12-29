# UX measurement

Runs Schmäh with invented sample data against fake services, does ten tasks in a real browser, and counts what
they cost. Nothing here runs in `bun test` or CI. Needs Nix (Postgres and Playwright come from nixpkgs).

```sh
bun tests/ux/run.ts                    # all tasks against this checkout
bun tests/ux/presets.ts                # presets, examples, drafts, settings and tablet layout
bun tests/ux/choices.ts                # dropdowns in forms, sentences, menus and dialogs
bun tests/ux/review.ts                 # localized examples, Worth a look, Undo and phone layout
bun tests/ux/run.ts 3 7                # only tasks 3 and 7
bun tests/ux/run.ts --root DIR --ui old   # another checkout, driven by the script for the old UI
bun tests/ux/shots.ts OUT_DIR          # screenshots of the main screens; --many with 20 apps, some in 40 languages
```

- `use-cases.md`: who the app is for. `log.md`: every round, with cost before and after.
- `tasks.ts`: start state, goal and penalties of each task, the same for every UI.
- `paths/`: how to do each task in one particular UI. This is the only part that changes when the UI does.
- `fakes.ts`, `stack.ts`, `seed.ts`, `sample/`: the services, the throwaway database, and what is in it.

## Tasks (frozen after the baseline)

All start on `/`, signed in, with the sample workspace. Task 1 starts signed out, in an empty workspace.
Success is checked in the database and in what the delivery API serves to apps, not on the screen.

1. **New user.** Sign in, connect `kellerkino`, get German going.
2. **What needs attention?** See that Werkstatt has 40 texts missing in German, Hofladen 300 in Viennese and 1 in
   German, and that nothing has been fetched for Stammtisch.
3. **Wrong text.** "Dein Warenkorb ist unbefüllt" was in an app. Find it by that sentence, make it
   "Dein Korb ist leer", and know that it is live.
4. **Ten by keyboard.** Type ten missing Viennese texts for Hofladen, without the mouse.
5. **Check on AI.** See the texts AI wrote for Hofladen in German since yesterday, and only those. Correct two:
   "Verwenden Sie den Gutschein-Code" and the opening hours' "Öffnen".
6. **New dialect.** Add Styrian to Hofladen, based on Austrian German, with tone instructions and two glossary terms.
7. **Failed agent.** Find out why Werkstatt was not translated, and translate what is missing.
8. **Switch project.** Start typing a Viennese text for Hofladen, switch to Werkstatt and translate one text there,
   come back and finish the first.
9. **Same place.** On one particular text: reload, go elsewhere and press Back, open the copied link in a new tab.
   Each has to show that text again.
10. **Recover.** Leave a half-typed translation and come back to it. Remove Tyrolean from Gipfelbuch, notice it was
    the wrong language, and get it back as it was.

## Cost (frozen after the baseline)

- 1 per click, per field filled, and per key press that is not typing (a combination like ⌘↵ is one press).
- 1 per screen change: another view fills the screen, a wizard moves on, or a dialog or drawer opens. A menu only
  costs its click. Moving to the next text or page inside the same view is not a screen change.
- 10 each time the UI loses work, says something untrue, does something with consequences without saying so, or
  destroys data with neither a confirmation nor an undo. The same cause counts once per task, so ten false messages in
  a row are 10, not 100.
- 50 for a task that cannot be done, instead of everything else.

Every penalty is a check the runner makes on the running app. It is not entered by hand.

## Review score (frozen after the baseline)

Two fresh subagents use the running app at desktop and phone width, light and dark, with the use cases and tasks above.
They don't see code, log, earlier scores or the goal. 1 to 10 each for real use, navigation, flow, trust, looks and
coherence. 5 is an ordinary internal tool, 8 stands next to the best products they know, 10 is better than those. Every
score below 9 names a screen and a reason. They drive the app with `drive.ts`.

## Goal (frozen after the baseline)

From one full review: cost at most half the baseline and no task at 50; every category averages 8 or more, no single
score below 7; both reviewers prefer the new app in a blind comparison.
