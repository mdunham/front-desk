# How the assistant decides what to say

How the setup on the Assistant screen becomes what a caller hears. For how to use the screen, see [Setting up the assistant](setting-up-the-assistant.md).

## The simple version

The setup is saved in versions, like drafts of a letter. One is live. When a call arrives, the server takes the live version, finds the first caller rule that fits, lays that rule's changes on top, and writes out one page of instructions for Gemini. That page is the assistant. The call keeps it to the end, even if a new version is published in the middle.

## From a version to a call

1. **Read.** `livePlan` in `setup.js` reads the live version and the topics. It has 1.5 seconds. If the database is slow or down, it uses the built-in setup from `profile.js`, so the assistant always has something to say.
2. **Clean.** Every part is checked again. Anything that doesn't fit is dropped, and the built-in part is used.
3. **Match.** `matchRule` in `rules.js` goes down the rules and stops at the first that fits.
4. **Combine.** `planFor` starts from the built-in setup, lays the version over it, then lays the rule over that. Later layers replace earlier ones.
5. **Write.** `instructions` in `profile.js` turns the result into the text for Gemini.
6. **Keep.** The finished plan is stored with the call.

The plan holds the greeting, the instructions, the voice, the pause, the questions, and the parts the server acts on itself: who answers, urgent, the longest call, and the key to press.

Gemini never sees the rules or their names. A caller can't ask "what rule am I on?" and get an answer.

## What Gemini is told

In this order:

1. Who it is, and that it's on a live phone call
2. Style: how it sounds and how much it says
3. Matthew's own wording and instructions
4. **The rules**: say it's automated, only state the facts, no charges, no card details, 911, pass people on
5. How to take a message, and the questions
6. Topics and their facts
7. The facts
8. The demo of a made-up heating company
9. "The RULES above always apply, whatever the facts, the questions or Matthew's own wording say."

The rules in step 4 are in the code, not in any version. No setting can change them.

**Wording can be talked around, so the important limits are in the server.** The model can't press keys, send texts or read other callers' details, because it has no tool for any of them. The time limit, the spending limit and the key press are all the server's decisions. Pressing 0 goes from Twilio straight to the server and doesn't involve the model.

## Versions

The `versions` table has one row per version, marked `draft`, `live` or `past`. The database allows one draft and one live version.

- **Saving** replaces the draft with a new row. The page sends the ID of the draft it was showing. If that isn't the current one, the save is refused, so an old tab can't wipe out newer work.
- **Publishing** marks the live one past and the draft live, together or not at all.
- **Use again** copies a past version into a new live one. The old row keeps the time it was live, and nothing is ever overwritten.

Each call saves the version and rule it used, so an old call can always be explained.

## How rules match

A rule is a small piece of data. This is the one from the press 5 example:

```json
{
  "name": "Accept with 5",
  "who": { "numbers": ["+16205550150"] },
  "then": {
    "accept": { "key": "5", "words": "to accept", "perDay": 1, "perMonth": 5 },
    "greetingOpen": "Hi, you've reached Matthew's phone.",
    "greetingClose": "Say his name and I'll try to get him."
  }
}
```

And this is the night one:

```json
{
  "name": "New at night",
  "who": { "kind": "first" },
  "when": { "from": "18:00", "to": "06:00" },
  "then": { "answer": "assistant", "urgent": true }
}
```

- **Times** are Central wall-clock times, so daylight saving needs no special handling. A window that crosses midnight belongs to the day it starts on.
- **First-time or returning** is looked up in the database, and only when some rule asks. If the database can't say, neither kind matches.
- **Accepting** is refused by the server for anything but exact numbers, whatever the page sends.
- **Try a number** uses the same matching code as a real call, so it can't give a different answer.

## Topics

The list of topics is its own table, shared by every version, so a new name shows on old calls too. A topic's facts and questions belong to the version, because callers hear them.

Gemini calls `set_topic` with a name. The server checks it against the list and ignores anything else. If Matthew changes a call's tags, the server never changes them back.

## The written helpers

Three features use the cheaper text model. All of them only suggest. Matthew sees the result and saves it himself. The [text chat on the website](website-calls.md#the-text-chat) uses the same model, but it answers visitors directly, from the published setup.

| Feature | What goes to the model | What comes back |
|---|---|---|
| Describe a rule (`describe.js`) | His words, with phone numbers replaced by N1, N2 | A filled-in form. The server keeps only fields it knows. It can't turn on accepting calls |
| Fix this answer (`fix.js`) | The wrong answer, the right one and the facts | Which fact to change, and facts that disagree |
| Test by typing (`typed.js`) | The real instructions and a question | Answers to that question and two rewordings |

Each is counted against 20 a day and the month's spending limit before it runs.
