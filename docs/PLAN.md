# The plan

Goal: when someone calls Consult Matt, Matthew can answer from his phone or browser, or let the assistant take it, and every call leaves an accurate message he can act on.

**Order: 1, 2, 5, 3, 4, 6, 7.** Phase 8 (calls from the website) is being built now, because Matthew asked for it on Dec 22, 2026. Phase 5 moved ahead of the Android app on Dec 21, 2026, because Matthew called it the big trick. To undo that, change this line back to 1 through 7. Nothing in phases 3 and 4 depends on it.

If the next item waits on Matthew, skip to the next one marked **[free]**, which needs nothing from him. Items marked **[hard]** need the most care and the most tests. Matthew chooses the model (Sonnet since Dec 21, 2026, to save usage).

## Decisions already made

| Question | Answer |
|---|---|
| Where it runs | Cloudflare's free plan: one Worker, a Durable Object per call, a D1 database. |
| What Hostinger does | Hosts consult-matt.com, and `fd.consult-matt.com` points at the Worker. His plan has no server that can carry live calls. |
| What the laptop does | Signs in to things and gives commands. It never has to stay on. |
| Android app | Native Kotlin and Compose, built by Claude in its cloud workspace. Installed straight on his phone, not through Google Play. |
| Web app | Small TypeScript app served by the same Worker, so sign-in stays simple. |
| Sign-in | Matthew only. A code by email, then a session per device he can cancel. |
| Calls he takes himself | Not transcribed. Time, length, and his own note. |
| Transcript notice | The greeting says it's automated and keeps a transcript. No "press 1 to agree". Keep the greeting in one place so this can change. |
| Transcripts kept | One year, changeable. Deleting a call deletes it from search too. No call audio is kept, except voicemails. |
| Texting | Only Matthew sends texts. The assistant never does. |
| Spending limit | Twilio is prepaid with auto-recharge off. Google has a monthly cap. The app adds a daily call limit, a call length limit and a running estimate. |
| How the assistant is set up | Saved versions with a default, caller rules and topics. The first matching rule wins. `docs/ASSISTANT.md`. |
| Accepting collect calls | Only exact numbers Matthew listed, with daily and monthly limits. The server presses the key, never the assistant. |
| More customers later | Give every table a `business_id`. Build nothing else for it yet. |

## Phase 1: one real call

Done when Matthew has called his own number five times and each call left one correct message.

- 1.1 **[free]** Put the starter in the repository and get tests running.
- 1.2 **[free]** Pressing 0 during the assistant's part tries Matthew, same as asking for a person. Twilio sends keypad presses on the live audio connection.
- 1.3 **[free]** Write `docs/phase-1-test.md`: a one-page script Matthew can follow on his phone.
- 1.4 Matthew's part, then the five calls. Fix whatever they turn up before moving on.

**Matthew's part**
- Make a free Cloudflare account (`npm run setup` signs in to it).
- Upgrade Twilio (it asks for a starting balance, usually about $20). Leave auto-recharge **off**. Buy one local 620 number with voice and texting.
- Get a Gemini key. Billing can stay off for tests with made-up details. Turn it on, with a monthly cap, before the number goes on the website.
- Get a Resend key.
- On the laptop: `cd worker`, `npm install`, `npm run setup`, then point the number at the address it prints. `worker/README.md` has the steps.
- Start texting registration (A2P 10DLC, sole proprietor). Approval can take days, so start now.

**The five calls:** let it go to the assistant and leave a message. Interrupt it, and correct a digit of the callback number. Ask for Matthew and don't pick up. Press 1 and take the call. Let the cell's own voicemail try to grab the call, and confirm the caller never hears it.

## Phase 2: the inbox on the web

Done when a call shows up in the browser with the right summary, and Matthew can find it by a word someone said.

- 2.1 **[free]** Database: people, calls, messages, transcript lines, reminders, usage. Save the call before anything else can fail.
- 2.2 **[free]** Sign-in, sessions, and sign out everywhere. Limit wrong codes.
- 2.3 **[free]** Inbox with All, Needs you and Missed. One thread per phone number.
- 2.4 **[free]** Transcript screen, message card, done, and "Remind me at 3".
- 2.5 **[free]** Search across names, numbers, transcripts, notes and texts.
- 2.6 **[free]** Business line screen: this month's estimate, limits, transcripts kept, blocked numbers, data download. At the limit, stop starting paid AI time and ring Matthew.
- 2.7 A practice copy built from `main`, with sample people only and no phone number, so Matthew can look before anything goes live. Real releases go out from `live`. Both use Cloudflare's GitHub connection, which Matthew connects once. It is not GitHub Actions, but check that it works with the account's billing lock before relying on it.
- 2.8 Call back from the business number: ring Matthew's cell, then connect the caller.

## Phase 3: prove the phone rings

The riskiest part, so it comes before any polish. A plain app with two buttons.

Done when the locked phone rings on Wi-Fi and on mobile data, 20 calls out of 20.

- 3.1 **[hard] [free]** The referee: one place on the server that decides Answer, Let assistant answer, timeout and hang-up. First valid one wins, late taps are told what happened, and a caller who hangs up ends everything. Test every pair of these arriving together.
- 3.2 **[hard]** Bare Android app: signs in, registers with Twilio, wakes from a push message, shows a full-screen call with Answer and Let assistant answer.
- 3.3 A thread that merges a change to `android/` builds the installable file in its workspace and attaches it to the thread. Matthew opens it on his phone. No GitHub Actions. See "Building the Android app" below.
- 3.4 If no app can ring, the cell rings with "press 1". Never both at once until that's been tested.

**Matthew's part:** a free Firebase project for push messages, a Twilio key for the app, and an Android signing key saved in the cloud environment (below). Write him exact steps when you get here.

### Building the Android app

Nothing here is proven yet. Start phase 3 by building a minimal Kotlin and Compose app to an installable file.

- **Network:** the build downloads the Android SDK and libraries from `dl.google.com`. The project's built-in cloud environment blocks it. Matthew selects an environment that allows it (Project settings, Environment).
- **Signing:** one key, made once by Matthew, so each update installs over the last. He runs `keytool -genkeypair -keystore frontdesk.jks -alias frontdesk -keyalg RSA -keysize 2048 -validity 10000` (needs a free Java install), keeps the file and password somewhere safe, and types them into that cloud environment as `ANDROID_KEYSTORE_B64` (the file as base64) and `ANDROID_KEYSTORE_PASSWORD`. Never in the repository, a chat or project memory. The build reads them, writes the key outside the repository, and never prints either. If the key is lost, the app has to be uninstalled and installed again.
- **Version:** `versionCode` is the number of commits on `main`, so it always goes up.
- **Delivery:** the file is attached to the thread. If the phone can't open it from there, add a download on fd.consult-matt.com behind the sign-in.

## Phase 4: the real app, and the browser rings too

Done when both ring together, he answers on either one, and the other stops within two seconds.

- 4.1 is in three parts, one pull request each:
  - 4.1a **[free]** Android app with sign-in, the inbox, and the line's on/off switch (the `off` setting on `/api/line`), with the off state obvious on the main screen.
  - 4.1b **[free]** One person's thread and the transcript: message card, done, reminders.
  - 4.1c **[free]** Search and new-message alerts. Alerts that arrive at once need 3.2's push messages.
- 4.2 Call screens: ringing, connecting, on a call, and "After your call" with his note. ("After your call" and notes are done for calls he takes on his cell, and for call backs. The rest needs 3.2.)
- 4.3 Phone check, with a test ring.
- 4.4 Browser ringing, after he clicks to turn it on. Only one tab rings.
- 4.5 **[free]** Who answers: three choices, work hours, favorites, ring time. This is the default, and a caller rule (5.4) can override it.
- 4.6 **[free]** Poor-signal states: last updated time, saved drafts, "answered on your laptop". (Last updated time is done. Drafts are done for notes (4.2) and texts (6.2), and the laptop note with 4.4.)

## Phase 5: teach the assistant

Read `docs/ASSISTANT.md` first. It has the design and the limits no setting can change.

Done when, from the browser, Matthew can change the voice, make a rule for one number, see calls tagged by topic, fix a wrong answer, test it and publish it, and a call already in progress keeps the old version.

- 5.1 **[hard] [free]** Saved versions: one draft, one live, all past ones kept. Start from `profile.js`, which stays as the fallback. One function turns a version, a number and a time into the plan for a call. Publish, and go back to an earlier version. Each call records the version it used. Test: the database is down, and the call still gets the built-in greeting.
- 5.2 **[free]** Voice and personality screen: pick a voice by listening, greeting, how much it says, tone, pauses. Save draft and Publish. A voice Google refuses falls back to the built-in one during the call.
- 5.3 **[free]** What it knows, what it asks and his own instructions. Answers to his questions show on the message card and in the email.
- 5.4 **[hard] [free]** Caller rules on the server: who, when, what changes, first match wins. Each call records its rule. Test: withheld numbers, two rules that both match, hours across midnight and a clock change, and that pressing 0 works under every rule.
- 5.5 **[free]** Caller rules screen: add, reorder, turn off, and "Try a number", which shows the rule that would apply and why. "Make a rule for this caller" from an inbox conversation.
- 5.6 **[free]** Describe a rule in plain words. A text model fills in the same form as a draft, and Matthew checks and saves it. It can't set up accepting collect calls.
- 5.7 **[free]** Topics: his list, tagged by the assistant during the call, corrected by him afterwards.
- 5.8 **[free]** Filter the inbox by topic, and find topics in search.
- 5.9 **[hard] [free]** Accept a collect-style call by pressing a key, only for numbers he listed and within his limits. Unlisted ones are never accepted. Teach the pretend Twilio to play a recording and receive the key. Test: a caller asking for a key press gets none, two calls at once can't pass the limit, and a goodbye or interruption can't press twice.
- 5.10 **[free]** Fix an answer from a transcript line. It changes one fact, and warns if two facts disagree.
- 5.11 **[free]** Test by typing, as any number, against the draft. The original question and two variations run by themselves. Say on the screen that the live voice may word things differently.
- 5.12 **[free]** Test the draft by talking, in the browser. Drafts never answer the real line.
- 5.13 The same screens in the Android app. Needs 4.1. Both apps use the same server requests, so the rules stay in one place.

**Matthew's part:** for collect calls: a prepaid account with the calling service, automatic refill off, then one real call to see if it reaches the number at all.

## Phase 6: texting

Needs the carrier approval started in phase 1.

- 6.1 **[free]** Receive texts into the thread. Honor STOP and HELP.
- 6.2 **[free]** Send texts, with sending, sent, delivered and failed. Never retry by itself when the result is unknown.
- 6.3 Turn it on once approved.

## Phase 7: live extras

Each one ships only if it recovers cleanly when it fails. Drop any that doesn't.

- 7.1 Live words while the assistant talks.
- 7.2 **[hard]** Take over a call from the assistant.
- 7.3 **[hard]** Hand a call to the assistant. One job at first: take a message.

## Phase 8: calls from the website

Matthew asked for this on Dec 22, 2026: a button on consult-matt.com that lets a visitor talk to him from their browser, without Twilio. How it works: `docs/guide/website-calls.md`.

Done when a visitor on a computer and one on a phone can each press the button and talk to Matthew, or to the assistant when he doesn't answer, and the call is in the inbox.

- 8.1 **[free]** (Done.) The server side: start a call from a browser, the assistant answers, limits, a written message when nobody can talk. Off until Matthew turns it on.
- 8.2 **[free]** (Done.) The call page visitors see, served from fd.consult-matt.com, and the on/off switch on the Business line screen. Says before the call that an assistant may answer and that it's written down.
- 8.3 **[hard] [free]** (Done.) Matthew answers on the Front Desk website. The assistant always goes first (changed Dec 22, 2026). Asking it for Matthew rings his open screens, and the referee picks one winner. He can block a visitor.
- 8.6 **[hard] [free]** (Done.) Take over a website call: it shows as a live call with its words, and one tap connects him from the screen he's on, a phone's browser too.
- 8.7 **[free]** (Done.) A text chat with the same assistant on the call page, with an option to switch to a call. In the inbox like a call.
- 8.4 (Done.) The button on consult-matt.com, in that site's own source so a later deploy keeps it. It says "Talk to Matthew's assistant" and opens the chat.
- 8.5 **[free]** (Done.) The Android app does the same while it's open: a website call shows as live with its words and nothing rings, one tap takes it over with the phone's microphone and speaker, and it rings if the visitor asks for him. Chats are named in the inbox. Ringing it while closed needs 3.2.

## Before selling this to anyone

- Ask a lawyer about the transcript notice, especially for callers in states where everyone must consent.
- Re-read Google's terms on who may use the service, including its rules about minors, for customers who serve households.
- Each customer needs their own texting registration.
