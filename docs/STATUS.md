# Status

Keep this under 60 lines. Replace old lines instead of adding to them.

**Phase:** 5 done except 5.13; 6 started (phase 1 waits on 1.4, which needs Matthew)
**Next item:** 3.2 (bare Android app; waits on Matthew). Next free: 4.1. 3.1 and 6.1 are built; 5.13 waits for 4.1, so phase 5 isn't finished. 2.7 waits on Matthew

## Waiting on Matthew

- [ ] Upgrade Twilio (auto-recharge off) and buy one 620 number. Set "A call comes in" to POST `https://fd.consult-matt.com/voice`. Also set "Call status changes" to POST `https://fd.consult-matt.com/status`, so a hang-up ends the call everywhere. And "A message comes in" to POST `https://fd.consult-matt.com/sms`.
- [ ] Then run the five calls in `docs/phase-1-test.md`.
- [ ] For 3.2: a free Firebase project, a Twilio key for the app and an Android signing key. The thread building 3.2 writes the exact steps.
- [ ] For 2.7: connect Cloudflare to GitHub once. Unverified whether the GitHub billing lock affects Cloudflare's builds.
- [ ] Before using collect calls: a prepaid account with the calling service, automatic refill off.

## Needs a real phone
Nothing here has taken a real call yet.
- [ ] Referee: hang up while the cell is still ringing, and check no assistant starts. "Let assistant answer" from an app moves a ringing call (needs the 3.2 app).
- [ ] Collect calls: whether one reaches a Twilio number at all, whether Google writes down a recording's words while the assistant stays quiet, and whether the service accepts the tone. A listed caller who talks without a 4-second pause hears no greeting for up to 45 seconds.
- [ ] Pressing 0 while the assistant talks rings Matthew, and a 3 PM reminder email arrives from the uploaded Worker.
- [ ] Off switch: turn the line off, call, and hear voicemail with no ring on your cell.
- [ ] Describe a rule: it has only met a pretend model. Try one with the real Google key and read the form (`worker/src/describe.js`).
- [ ] Call back: the cell rings, pressing 1 connects, the other phone shows the business number, and the cell's voicemail never connects anyone.
- [ ] The cost estimate: after the first real calls, compare the Business line screen with the Twilio and Google bills. How often Google reports usage during a call is a guess until then (`reportedCost` in `worker/src/prices.js`).
- [ ] With the real Google key. Test by typing: the three answers read like the assistant. Fix this answer: it picks the right fact and spots one that disagrees.
- [ ] Talk to the draft: with the real Google key, on a laptop and on the phone, check you hear it, it hears you, and it doesn't hear itself.
- [ ] Texts: text the business number from another phone and see it in the inbox. Text STOP, then START. Receiving may work before texting registration is approved; unproven.
- [ ] The stall watchdog's timing (nudge after 6 quiet seconds, ring Matthew 5 seconds later).

## Finished

- 6.1: incoming texts (`worker/src/texts.js`, `migrations/0011_texts.sql`). `/sms` saves them into the sender's conversation, the inbox, search and the download. Nothing is texted back; Twilio answers STOP and HELP, and opt-outs are remembered. Their cost isn't in the month's estimate. Tested with pretend texts in `npm test` and a browser (Dec 22, 2026)
- 3.1: the referee (`worker/src/referee.js`). One winner between the cell, app taps, timeout and hang-up; late taps are told why; `GET`/`POST /api/calls/<sid>/ring` for the app; `/status` for hang-ups. 3.2 rings the app with `<Client>` and reports its pickup as `connect`. Tested with every pair and pretend calls (Dec 22, 2026)
- 5.12: "Talk to the draft" on the Test tab. The browser's microphone goes through the Worker to the live voice, set up as a call would be (`worker/src/talk.js`, `voice.js`). Nothing is saved or rung. 3 minutes, 5 a day, one at a time, counted in the monthly estimate. Tested with a pretend voice and a browser with a fake microphone (Dec 22, 2026)
- 5.11: a Test tab on the Assistant screen. A typed question is answered by the draft as any number at any day and time, with two other ways of asking it (`worker/src/typed.js`). One text model request per test, from the same 20 a day. No phone numbers are sent. No migration. Tested with a pretend model and a browser (Dec 22, 2026)
- 5.10: "Fix this" under an assistant line on a transcript. A text model picks the one fact and names others that disagree; only his Save puts it in the draft (`worker/src/fix.js`). It gets his correction and his facts, not the caller's words, and shares the 20 a day with "Describe a rule"; a long setup sets aside more money first. Tested with a pretend model and a browser (Dec 22, 2026)
- 5.9: a caller rule for exact numbers can press a key to accept a collect call, within daily and monthly limits that count every accepted call (`worker/src/collect.js`, `migrations/0010_collect.sql`). Unlisted collect calls get voicemail. Pretend Twilio receives the key; you read the recording aloud. Tested with pretend calls in `npm test` (Dec 22, 2026)
- 5.8: a topic picker above the inbox (tab counts follow it), and search finds calls by topic name (`worker/src/inbox.js`, `search.js`). No migration. Tested with pretend calls in `npm test` and a browser with made-up data (Dec 22, 2026)
- 5.7: topics. A Topics tab (name, how to recognize it, and facts and questions that go with the draft), `set_topic` on calls, a "Tag the call with" choice on caller rules, and tags he can add or remove on any call (`worker/src/topics.js`, `migrations/0009_topics.sql`). Tested with pretend calls in `npm test` and a local browser. Whether the real voice tags well is unproven (Dec 22, 2026)
- 5.6: "Describe a rule" on the Caller rules tab. A text model (`TEXT_MODEL`) fills in the rule form; nothing is saved until Matthew saves the draft. Phone numbers are never sent to the model. 20 a day, counted in the monthly estimate (`worker/src/describe.js`). Tested with a pretend model in `npm test` and a local browser (Dec 22, 2026)
- 5.5: Caller rules tab on the Assistant screen: add, reorder, turn off, groups, "Try a number" (`explain` in `worker/src/rules.js`), "Make a rule for this caller" on a conversation, and "Number verified" on the transcript (`migrations/0008_verified.sql`). Rules are saved and published with the rest of the draft. Tested with pretend calls in `npm test` and a local browser (Dec 22, 2026)
- 5.4: caller rules on the server (`worker/src/rules.js`, saved in each version under `rules` and `groups`). The rule is picked when the call arrives and kept for the call; it shows on the transcript screen (`migrations/0007_rules.sql`). Topic tags wait for 5.7, key-press accepting for 5.9. Tested with pretend calls in `npm test` (Dec 22, 2026)
- Off switch on the Business line screen (the `off` setting): callers get voicemail, nothing rings, no assistant time. "Line is off" shows in the header. Tested with pretend calls (Dec 22, 2026)
- 5.1 to 5.3: saved versions, the Assistant screen (voice, greeting, personality, pauses), and facts, questions and own instructions (`setup.js`, migrations 0005 and 0006). Voice samples are in `worker/voices`. How Google refuses a voice is a guess (Dec 22, 2026)
- 1.1, 1.2, 2.1 to 2.6 and 2.8: starter, pressing 0, saved calls, sign-in, inbox, transcripts and reminders, search, Business line screen, call back. Git history has the details. Look: "Direction" in `docs/DESIGN.md` (Matthew asked for a modern, utilitarian AI product he could sell) (Dec 21 and 22, 2026)

## Cloudflare

- Address: https://fd.consult-matt.com (Twilio webhook: POST `/voice`). It answers from outside; live audio through it is unproven. Fallback: https://frontdesk.md-inventory.workers.dev.
- DNS stays at Hostinger. `fd` points at the Pages project `frontdesk-door`, whose only code is `worker/door/_worker.js`.
- The Worker there runs `main` at 05a3b04 (5.1 and the off switch, migration 0005 applied; checked by hash, Dec 22). 5.2 is not uploaded yet. Uploads are manual until plan 2.7. Not yet proven there: a call saving to the live database, or a real call back.
- The next upload needs: first apply `worker/migrations/0006_answers.sql`, then `0007_rules.sql`, then `0008_verified.sql`, then `0009_topics.sql`, then `0010_collect.sql`, then `0011_texts.sql`, to the database (the new code can't save calls or messages without them), then every file in `worker/src` (`rules.js`, `describe.js`, `topics.js`, `collect.js`, `fix.js`, `typed.js`, `talk.js`, `voice.js`, `referee.js` and `texts.js` are new) with the `TEXT_MODEL` setting. No new secrets or Durable Object class. Voice samples aren't uploaded: the Worker reads them from `main` on GitHub, so they stop playing if the repository is made private.

## Learned the hard way

- Settings, blocked numbers and running costs live in one Durable Object named `line:consult-matt`, so uploads don't undo them. Values in `wrangler.jsonc` are only where they start.
- Each assistant call sets aside the most it could cost, then swaps in the real estimate when it ends. The assistant pauses when there isn't room for one more. If the settings can't be read, no paid time starts.
- At a limit, Matthew's cell rings once, then voicemail. Blocked callers go straight to voicemail (a caller always reaches something), with no ring, email or open request. Hidden numbers can't be told apart, so one setting covers them all.
- Search is kept by database triggers. A new searchable table needs its own insert and delete triggers, as in `0003_search.sql`. D1 limits a LIKE pattern to 50 bytes.
- A call's Durable Object can write to the database up to three days later, so deleting a call (not built yet) must clear that object too.
- Twilio rings about 5 seconds longer than the timeout you give it.
- Twilio's free trial blocks live audio and forwarding, so real calls need an upgraded account.
- New web routes go in `signedInApi` in `worker/src/signin.js`, where a session is already required. Anything that changes data must send the page's own `Origin`.
