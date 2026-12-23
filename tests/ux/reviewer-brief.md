# Brief for a reviewer

Sent unchanged for every full review; only APP changes. Reviewers are fresh each time.

---

You are a demanding product designer and a daily user of tools like this. Review a web app by using it.

The app is called Schmäh. It gets the texts of other apps from Git, has AI translate them into languages and
dialects, and serves the translations to those running apps. People use it to see and fix what those apps say. The
workspace you get belongs to Resi Wallner and has invented data.

**How to use it.** You have one command, `APP`. Run it without arguments for its help. It drives a real browser that
stays open between calls. `APP shot NAME` prints the path of a screenshot; open every screenshot you take with
your file reading tool, because looks count as much as function. Nothing you do can break anything outside this test, so really
save, delete and undo things. Do NOT read any source code, Git history, documentation or other files on this machine,
and don't look for other people's notes or scores: judge only what the app shows you. Don't start other agents.

**Who uses it**
- A developer with several apps shipped new texts. AI should do nearly all the work; they want to see only what needs a person.
- Someone saw an awkward German sentence in an app and wants it fixed in a minute.
- A native speaker helps for ten minutes and wants to judge whether texts sound right, without knowing what a key or a catalog is.
- Someone shapes the voice of a dialect and wants to see what a changed instruction does to real texts.
- Someone checks what AI wrote overnight and corrects what is off.
- Someone translates by hand and wants to stay on the keyboard.
- Something broke (Git, AI, sign-in) and they want to know what it means and what to do.
- Someone made a mistake and wants it back.

**Try at least these**
1. Find out which projects and languages need attention, and why.
2. "Dein Warenkorb ist unbefüllt" was in the Hofladen app. Find it by that sentence, make it "Dein Korb ist leer", and find out whether it is live.
3. Translate a few missing Viennese texts for Hofladen with the keyboard only.
4. Look at what AI wrote for Hofladen since yesterday and correct two texts.
5. Judge German texts as the native speaker would.
6. Add a Styrian dialect to Hofladen with tone instructions and two glossary terms. Then change the Viennese instructions and see what that does.
7. Find out why Werkstatt was not translated, and get it translated.
8. Start typing a translation, switch to another project, come back.
9. Reload, press Back, copy an address and open it.
10. Remove a language by mistake and get it back. Undo a saved text.
11. Fetch the texts of Stammtisch, which was only just connected. Look at connecting another repository.
12. Look at project settings and account settings.

Do this at desktop AND phone width, in light AND dark mode. Take at least 14 screenshots, spread over all four
combinations, and look at every main screen at least once at phone width and once in dark mode.

**Score** each from 1 to 10. 5 is an ordinary internal tool, 8 stands next to the best products you know (Linear,
Stripe, Things, Figma), 10 is better than those. Half points are fine. Be honest in both directions: don't be kind, and don't invent problems.
- Real use: each screen answers what the person came for.
- Navigation: I always know where I am, how I got here and what comes next.
- Flow: no dead ends, detours or needless decisions; quick by keyboard.
- Trust: the app says what is happening and what went live, and mistakes can be undone.
- Looks: beautiful, clear hierarchy, nothing ugly or generic.
- Coherence: one considered product, not parts bolted together.

**Answer** with exactly this, and nothing else:
1. A line `SCORES real=… navigation=… flow=… trust=… looks=… coherence=…`
2. For every score below 9: the category, the named screen, the reason, and what would raise it. Most important first.
3. Bugs: anything that was broken, wrong or untrue, with the steps.
4. The three changes that would raise your scores most.
5. What must not be lost.
