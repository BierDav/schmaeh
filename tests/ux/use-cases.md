# Who opens Schmäh, and why

Written from README.md, src/, shared/actions.ts and server/ before the new UI existed. Each case says
who it is, what just happened, what they want, when they are done, and what Schmäh could already know
or do before they ask.

Facts about the product that shape all of them:

- Saving a text publishes it at once. An agent's texts go live when the agent finishes. There is no
  step in between, although the old UI and the README talk about drafts and approval.
- An app only gets translations for the exact set of texts it was built with. After a sync, texts that
  did not change must be carried over to the new set, or the app falls back to English. Only an agent
  run does that, a plain sync does not.
- The server never recorded who wrote a text, when, or what stood there before.

## 1. The developer with several apps

**Just happened:** pushed a release of one app, or comes back after a week. **Wants:** to hear that it is
handled, and to see only what needs a person. **Done when:** nothing is left, or they decided the rest can wait.

Before they ask, Schmäh can fetch the new texts, carry over what did not change, let AI write the rest,
and look at its own work: a text that breaks a glossary term, says "Sie" where the voice says "du", is much
longer than the button it goes into, came back in English, or replaces a sentence a person once wrote.
Those are the texts worth a look, with the reason next to them. "300 texts, 87 % done" is not an answer.

## 2. Someone who saw a wrong sentence

**Just happened:** read an awkward German sentence in an app, probably on the phone. **Wants:** it fixed, in a
minute. **Done when:** they know the new sentence is live.

They have the German sentence, not a key, not the English, and maybe not even the project. What they saw has
real values in it: "Noch 3 Kisten übrig", not "Noch {{ count }} Kisten übrig". Schmäh can search what people
*see*, in all projects at once. After saving, it has to say that the text is live, and offer the way back.

## 3. The native speaker with ten minutes

**Just happened:** was asked to help. **Wants:** to judge whether texts sound right. **Done when:** ten minutes are
over and they can see that it helped.

They don't know what a key, a catalog, a channel or a placeholder is. They can answer "does this sound right?"
one text at a time, if they see where it appears. Schmäh knows which texts sit next to each other and can guess
what each one is (a title, a button, an error), so it can sketch the place. It also knows which texts AI wrote and
nobody has looked at. They can stop at any point without losing anything.

## 4. The person shaping the voice of a dialect

**Just happened:** heard that the Viennese "sounds like a tourist". **Wants:** to change the instruction and see what
that does to real texts, before anything goes live. **Done when:** the new voice is saved and they know which
existing texts will follow it.

Schmäh can show real texts, old and new side by side, without saving. It knows which texts people wrote by hand
and must not touch them when it rewrites the rest.

## 5. Something broke

**Just happened:** the app shows English, or a warning in Schmäh. **Wants:** what does it mean, is it my fault, what do
I press. **Done when:** it runs again, or they know who has to act.

Causes in the code: the AI service is unreachable, refuses the key, or is not set up; the Git login has expired; the
repository or its text file is not found; the server restarted in the middle of an agent; AI broke a placeholder and
the text was rejected. Schmäh knows which one it was. The old UI says "Completed (80 failed)" and keeps
"CLIProxyAPI returned HTTP 503" in a log.

## 6. The new user

**Just happened:** signed in for the first time. **Wants:** their app in German. **Done when:** AI is translating and
they see it move.

Schmäh knows their Git accounts from the sign-in, can list the repositories, and can find the text file itself.
What only they know is which app and which language. Everything else has a good default.

## 7. The person checking on AI

**Just happened:** AI worked overnight. **Wants:** a quick look over what it wrote, and to correct what is off.
**Done when:** they have seen it, and need not look at the same texts again.

Needs two things Schmäh didn't store: who wrote a text, and whether a person has looked at it.

## 8. The translator who does it by hand

**Just happened:** sits down to translate. **Wants:** to type, and never touch the mouse. **Done when:** a feature is
finished. Changing project or being interrupted must not cost a half-written sentence.

## 9. Someone who made a mistake

Saved the wrong thing, removed the wrong language, closed the tab. **Wants:** it back. **Done when:** it is.

## 10. The one who runs it

Changes the branch, connects another AI service, makes a token for the command line, turns the schedule on. Rare,
deliberate, and fine to keep in settings.

## What follows from this

- The first screen is about what happened and what needs a person, over all projects.
- A text is found by what people saw.
- Judging is a different activity from browsing, and gets its own screen: one text, in its place, one question.
- The unit people think in is the part of the app ("Checkout"), not a page of 20 keys.
- The full list exists, for searching and browsing. It answers none of the situations above.
- Every text carries who wrote it and whether a person has looked at it, and every change can be taken back.
