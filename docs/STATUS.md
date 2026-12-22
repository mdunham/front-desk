# Status

Keep this under 60 lines. Replace old lines instead of adding to them.

**Phase:** 4 started (4.1); 5 done; 6: 6.1 and 6.2 done; 7: 7.1 to 7.3 done (phase 1 waits on 1.4, which needs Matthew)
**Next item:** 3.2 (bare Android app) and 2.7 wait on Matthew. No item marked [free] is left. Can be built without him, against pretend Twilio: 4.5 (who answers), the after-call note in 4.2

## Waiting on Matthew

- [ ] Release phase 5 (PR 39): run Astra's phase check, then merge. The Worker needs uploading from `main` before the app's Assistant tab works.
- [ ] Upgrade Twilio (auto-recharge off) and buy one 620 number. Set "A call comes in" to POST `https://fd.consult-matt.com/voice`. Also set "Call status changes" to POST `https://fd.consult-matt.com/status`, so a hang-up ends the call everywhere. And "A message comes in" to POST `https://fd.consult-matt.com/sms`.
- [ ] Then run the five calls in `docs/phase-1-test.md`.
- [ ] For 6.3: finish texting registration (A2P 10DLC) and say when it's approved. Sending is built but off (`TEXTING` in `worker/wrangler.jsonc`).
- [ ] For 3.2: a free Firebase project, a Twilio key for the app and an Android signing key. The thread building 3.2 writes the exact steps.
- [ ] For 2.7: connect Cloudflare to GitHub once. Unverified whether the GitHub billing lock affects Cloudflare's builds. Before using collect calls: a prepaid account with the calling service, automatic refill off.

## Needs a real phone
Nothing here has taken a real call yet.
- [ ] Take over (7.2): while the assistant is on a call, tap "Take over the call", answer your cell and press 1. The caller should hear "Matthew is joining" and then you. Then try it without pressing 1: the assistant should carry on. Hand off (7.3): while on a call on your cell, tap "Hand off to the assistant" (website or app); your phone should drop and the caller hear it offer to take a message. Try it on a call you took over too.
- [ ] Live words (7.1): with the website and the app open, call and let the assistant answer. The words should appear a second or two behind, Hide and Show should work, and it should say the assistant is off the call when you hang up.
- [ ] Android app (4.1a): install it, sign in with the emailed code, see the inbox, turn the line off and on. Then open a caller, read a transcript, tap Done, Reopen and the reminder button, and use Android's back gesture. So far it has only run on a computer.
- [ ] Android app (4.1c): search; turn alerts on (M circle), leave a message from another phone, and see the alert within 15 minutes or so, with the app closed and after a restart. Samsung may delay it.
- [ ] Android app (5.13a, b): Assistant tab. Add a rule with a time window and check the clock picker. Add a topic, and use Fix this on a real transcript. Talk to the draft, on speaker and on headphones: it should hear you and not itself. Change the greeting, publish, and check the website shows it. Tap Hear on a voice (playing sound has not been tried). Turn the phone with unsaved typing and check it stays.
- [ ] Referee: hang up while the cell is still ringing, and check no assistant starts. "Let assistant answer" from an app moves a ringing call (needs the 3.2 app).
- [ ] Collect calls: whether one reaches a Twilio number at all, whether Google writes down a recording's words while the assistant stays quiet, and whether the service accepts the tone. A listed caller who talks without a 4-second pause hears no greeting for up to 45 seconds.
- [ ] Pressing 0 while the assistant talks rings Matthew, and a 3 PM reminder email arrives from the uploaded Worker. Off switch: turn the line off, call, and hear voicemail with no ring on your cell.
- [ ] Describe a rule: it has only met a pretend model. Try one with the real Google key and read the form (`worker/src/describe.js`).
- [ ] Call back: the cell rings, pressing 1 connects, the other phone shows the business number, and the cell's voicemail never connects anyone.
- [ ] The cost estimate: after the first real calls, compare the Business line screen with the Twilio and Google bills. How often Google reports usage during a call is a guess until then (`reportedCost` in `worker/src/prices.js`).
- [ ] With the real Google key. Test by typing: the three answers read like the assistant. Fix this answer: it picks the right fact and spots one that disagrees. Talk to the draft: with the real Google key, on a laptop and on the phone, check you hear it, it hears you, and it doesn't hear itself.
- [ ] Texts: text the business number from another phone and see it in the inbox. Text STOP, then START. Receiving may work before texting registration is approved; unproven.
- [ ] Sending texts (once approved and on): send one from the inbox, see it arrive and turn to Delivered. Text STOP and check the box goes away.
- [ ] The stall watchdog's timing (nudge after 6 quiet seconds, ring Matthew 5 seconds later).

## Finished

- 7.3: hand a call you're on to the assistant, which takes a message, web and Android (`worker/src/handoff.js`). Calls that came in only, not ones you placed with Call back. Tested with pretend calls in `npm test` and Android unit tests (Dec 22, 2026)
- 7.2: take over a call from the assistant, web and Android (`worker/src/takeover.js`). Rings your cell; the assistant stays on until you press 1, then the caller joins you through a Twilio queue. If you drop first, they get voicemail. Tested with pretend calls in `npm test` and Android unit tests; the pretend-Twilio page can't try it (Dec 22, 2026)
- 7.1: live words while the assistant is on a call, web and Android (`worker/src/live.js`, `GET /api/live`). Asked every 2 seconds during a call, 6 otherwise, only while on screen. A failed ask keeps the words and says they may be behind. Tested with pretend calls in `npm test`, Android unit tests and screenshots (Dec 22, 2026)
- 6.2: send texts from a conversation on the web (`worker/src/send.js`, `migrations/0012_sent_texts.sql`). Off until 6.3. One tap sends once, nothing retries itself, 30 a day, counted against the month's limit, none after STOP or to blocked numbers. The Android app doesn't show or send them yet. Tested with pretend Twilio in `npm test` and a browser (Dec 22, 2026) 6.1: incoming texts (`worker/src/texts.js`, `migrations/0011_texts.sql`). `/sms` saves them into the sender's conversation, the inbox, search and the download. Nothing is texted back; Twilio answers STOP and HELP, and opt-outs are remembered. Their cost isn't in the month's estimate. Tested with pretend texts in `npm test` and a browser (Dec 22, 2026)
- 5.13a: the app's Assistant tab (voice, greeting, personality, facts, questions, draft, publish, earlier versions); 5.13b: caller rules, groups, Describe a rule (not tried from the app), Try a number; 5.13c: topics, Test by typing, Fix this (no real model yet); 5.13d: Talk to the draft (pretend voice only). Uses the web page's requests. Tested with unit tests and by publishing from the screen against a local Worker (Dec 22, 2026). 4.6, the part that can work today: on a bad connection the inbox, history and line screens say when they were last updated, web and Android. A web read gives up after 20 seconds and tries again when the signal is back. Saved drafts go with 4.2 (notes) and 6.2 (texts), and "answered on your laptop" with 4.4. Tested in `npm test`, Android unit tests and a browser (Dec 22, 2026)
- 4.1: the Android app (`android/`): email-code sign-in, inbox, line switch, one caller's history, transcripts, Done, 3 PM reminder, search, and message alerts (a check every 15 minutes; instant ones need 3.2's push). No Call back button yet. Throwaway signing key until Matthew makes one. Tested with `./gradlew testDebugUnitTest` and by walking the screens against a local Worker (Dec 22, 2026)
- 3.1: the referee (`worker/src/referee.js`). One winner between the cell, app taps, timeout and hang-up; late taps are told why; `GET`/`POST /api/calls/<sid>/ring` for the app; `/status` for hang-ups. 3.2 rings the app with `<Client>` and reports its pickup as `connect`. Tested with every pair and pretend calls (Dec 22, 2026). 5.10 to 5.12: "Fix this" on a transcript (`fix.js`), and the Test tab: typed questions (`typed.js`) and "Talk to the draft" (`talk.js`, `voice.js`; 3 minutes, 5 a day). Tested with pretend models and a browser (Dec 22, 2026) 5.9: a caller rule for exact numbers can press a key to accept a collect call, within daily and monthly limits that count every accepted call (`worker/src/collect.js`, `migrations/0010_collect.sql`). Unlisted collect calls get voicemail. Pretend Twilio receives the key; you read the recording aloud. Tested with pretend calls in `npm test` (Dec 22, 2026). 5.4 to 5.8: caller rules and their screen, "Describe a rule", topics and the topic filter (`rules.js`, `describe.js`, `topics.js`, migrations 0007 to 0009). Whether the real voice tags topics well is unproven (Dec 22, 2026) 5.1 to 5.3: saved versions, the Assistant screen (voice, greeting, personality, pauses), and facts, questions and own instructions (`setup.js`, migrations 0005 and 0006). Voice samples are in `worker/voices`. How Google refuses a voice is a guess (Dec 22, 2026). 1.1, 1.2, 2.1 to 2.6 and 2.8: starter, pressing 0, saved calls, sign-in, inbox, transcripts and reminders, search, Business line screen, call back. The off switch sends callers to voicemail. Git history has the details. Look: "Direction" in `docs/DESIGN.md` (Matthew asked for a modern, utilitarian AI product he could sell) (Dec 21 and 22, 2026)

## Cloudflare

- Address: https://fd.consult-matt.com (Twilio webhook: POST `/voice`). It answers from outside; live audio through it is unproven. Fallback: https://frontdesk.md-inventory.workers.dev.
- DNS stays at Hostinger. `fd` points at the Pages project `frontdesk-door`, whose only code is `worker/door/_worker.js`.
- The Worker there runs `main` at 05a3b04 (5.1 and the off switch, migration 0005 applied; checked by hash, Dec 22). 5.2 is not uploaded yet. Uploads are manual until plan 2.7. Not yet proven there: a call saving to the live database, or a real call back.
- The next upload needs: first apply `worker/migrations/0006_answers.sql`, then `0007_rules.sql`, then `0008_verified.sql`, then `0009_topics.sql`, then `0010_collect.sql`, then `0011_texts.sql`, then `0012_sent_texts.sql`, to the database (the new code can't save calls or messages without them), then every file in `worker/src` (`rules.js`, `describe.js`, `topics.js`, `collect.js`, `fix.js`, `typed.js`, `talk.js`, `voice.js`, `referee.js`, `texts.js`, `send.js`, `live.js`, `takeover.js` and `handoff.js` are new) with the `TEXT_MODEL` and `TEXTING` settings. No new secrets or Durable Object class. Voice samples aren't uploaded: the Worker reads them from `main` on GitHub, so they stop playing if the repository is made private.

## Learned the hard way

- Settings, blocked numbers and running costs live in one Durable Object named `line:consult-matt`, so uploads don't undo them. Values in `wrangler.jsonc` are only where they start.
- Each assistant call sets aside the most it could cost, then swaps in the real estimate when it ends. The assistant pauses when there isn't room for one more. If the settings can't be read, no paid time starts.
- At a limit, Matthew's cell rings once, then voicemail. Blocked callers go straight to voicemail (a caller always reaches something), with no ring, email or open request. Hidden numbers can't be told apart, so one setting covers them all.
- Search is kept by database triggers. A new searchable table needs its own insert and delete triggers, as in `0003_search.sql`. D1 limits a LIKE pattern to 50 bytes.
- A call's Durable Object can write to the database up to three days later, so deleting a call (not built yet) must clear that object too.
- Twilio rings about 5 seconds longer than the timeout you give it.
- Twilio's free trial blocks live audio and forwarding, so real calls need an upgraded account.
- New web routes go in `signedInApi` in `worker/src/signin.js`, where a session is already required. Anything that changes data must send the page's own `Origin`.
