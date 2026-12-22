# How Front Desk works

The full explanation of what was built, why each part was chosen, and how the code does its job. Every page starts in plain language and gets more technical as it goes, so you can stop reading when you have what you need.

| Read this | When you want to |
|---|---|
| [Setting up the assistant](setting-up-the-assistant.md) | Change what callers hear, with worked examples. Includes pressing 5 to accept a call from one number |
| [Why these parts](why-this-stack.md) | Explain why it runs on Cloudflare, Twilio and Gemini, and what the other choices were |
| [What happens on a call](calls.md) | Follow a call from the first ring to the last email |
| [Calls and chats from the website](website-calls.md) | Know how a visitor can type or talk with the assistant from their browser |
| [The voice](voice.md) | Know how a phone call and an AI model talk to each other |
| [How the assistant decides what to say](assistant.md) | Know how versions, caller rules and topics work in the code |
| [Data, sign-in and costs](data-and-security.md) | Know what is kept, who can see it, and what stops a surprise bill |
| [The website and the Android app](apps.md) | Know how the two screens are built |
| [Testing and uploading](testing-and-uploads.md) | Prove a change works, then put it on the real line |

Other documents: [`PLAN.md`](../PLAN.md) is what gets built and in what order. [`STATUS.md`](../STATUS.md) is where things stand today. [`DESIGN.md`](../DESIGN.md) is how the screens should look. [`ASSISTANT.md`](../ASSISTANT.md) is the original design for the assistant's setup.

## In one minute

Someone calls the business number. Twilio, the phone company, asks our server what to do. The server looks at who is calling and rings Matthew's cell, starts the assistant, or takes a voicemail.

If the assistant answers, Twilio sends the caller's voice to our server as a live stream. The server passes it to Google's Gemini, which listens and talks back. When the call ends, the server saves the transcript and any message, and emails Matthew. He reads it on the website or in the Android app.

```mermaid
flowchart LR
  caller([Caller]) <--> twilio[Twilio<br>phone network]
  twilio <-->|instructions and live audio| door[Cloudflare Pages<br>fd.consult-matt.com]
  door <--> worker[Cloudflare Worker<br>all the server code]
  worker <--> object[Durable Objects<br>one per call, one for settings]
  object <-->|live audio| gemini[Google Gemini<br>voice]
  object --> d1[(D1 database<br>calls, messages, setup)]
  worker <--> d1
  worker --> resend[Resend<br>email]
  twilio <--> cell([Matthew's cell])
  web([Website]) <--> door
  app([Android app]) <--> door
```

## What is proven and what isn't

**No real phone call has gone through this yet.** The Twilio account still has to be upgraded and a number bought. Until then:

- **Tested with pretend calls.** `npm test` plays the part of Twilio, Gemini and the email service, and checks every path a caller can take.
- **Tried for real:** sign-in with an emailed code, the website, installing the Android app, and a spoken conversation with the real Gemini voice from a laptop.
- **Not proven:** anything that needs a real phone. The list is under "Needs a real phone" in [`STATUS.md`](../STATUS.md), which is also where to look for what is on the live line today. Collect calls, including the press 5 example, are on that list.

## The files

| Folder | What is in it |
|---|---|
| `worker/src/` | The server. 32 small JavaScript files, plus `page.html`, which is the whole website, and `call.html`, the page website visitors chat and call from |
| `worker/migrations/` | The database's structure, as numbered steps |
| `worker/test/` | Pretend Twilio, Gemini and email, and the tests that use them |
| `worker/pretend-twilio/` | A page for calling the assistant from a laptop with no phone account |
| `worker/voices/` | A short recording of each voice on offer |
| `worker/door/` | The one-line forwarder behind fd.consult-matt.com |
| `android/` | The Android app |
| `docs/` | The plan, the design, the status and this guide |

Inside `worker/src/`:

| File | Its job |
|---|---|
| `index.js` | Every address Twilio calls, and the `Call` object that runs one call |
| `webcall.js` | Calls that start from the button on consult-matt.com |
| `chat.js` | The text chat on the call page |
| `route.js` | Who answers: Matthew first, the assistant, or only Matthew |
| `referee.js` | Makes sure only one phone or the assistant gets a ringing call |
| `voice.js`, `audio.js` | Connecting to Gemini, and converting sound between it and the phone network |
| `profile.js` | The built-in setup, and the rules no setting can change |
| `setup.js` | Drafts, publishing and earlier versions, and the finished plan for each call |
| `rules.js`, `topics.js`, `collect.js` | Caller rules, topics, and pressing a key to accept a call |
| `describe.js`, `fix.js`, `typed.js`, `talk.js` | Describe a rule, Fix this answer, Test by typing, Talk to the draft |
| `callback.js`, `takeover.js`, `handoff.js`, `live.js` | Call back, take over, hand off, and the live words |
| `line.js`, `prices.js` | Settings, blocked numbers, limits and the cost estimate |
| `notes.js` | Notes on calls, and which calls just ended |
| `usage.js` | The Used and left meters: Twilio's balance and the count of requests to Google |
| `store.js`, `inbox.js`, `search.js`, `reminders.js` | Saving calls, the inbox, search, and "Remind me at 3" |
| `texts.js`, `send.js` | Texts that come in, and texts Matthew sends (off for now) |
| `signin.js` | Sign-in, and every address the website and app use |

## Words used here

- **Webhook**: an address on our server that another company calls when something happens. Twilio calls `/voice` when the phone rings.
- **TwiML**: the instructions we send back to Twilio, such as "say this" or "ring that number".
- **WebSocket**: a connection that stays open so both sides can send at any time. Live audio needs one.
- **Worker**: our server code, running on Cloudflare.
- **Durable Object**: a small piece of the server with its own memory and storage that handles one thing at a time. Each call gets its own.
- **D1**: Cloudflare's database.
- **Token**: the unit an AI model is billed by, a slice of a word or of sound.

## Keeping this current

Every pull request that changes how something works updates the page here that describes it. The rule is in [`AGENTS.md`](../../AGENTS.md). If a page and the code disagree, the code is right and the page needs fixing.
