# Status

Keep this under 60 lines. Replace old lines instead of adding to them.

**Phase:** 2, the inbox on the web (phase 1 waits on 1.4, which needs Matthew)
**Next item:** 5.10, fix an answer from a transcript line. 2.7 waits on Matthew

## Waiting on Matthew

- [ ] Upgrade Twilio (auto-recharge off) and buy one 620 number. Set "A call comes in" to POST `https://fd.consult-matt.com/voice`.
- [ ] Then run the five calls in `docs/phase-1-test.md`.
- [ ] For 2.7: connect Cloudflare to GitHub once. Unverified whether the GitHub billing lock affects Cloudflare's builds.

- [ ] Before using collect calls: a prepaid account with the calling service, automatic refill off.

## Needs a real phone

- [ ] Everything. Nothing here has taken a real call yet.
- [ ] Collect calls: whether one reaches a Twilio number at all, whether Google writes down a recording's words while the assistant stays quiet, and whether the service accepts the tone. A listed caller who talks without a 4-second pause hears no greeting for up to 45 seconds.
- [ ] Off switch: turn the line off, call, and hear voicemail with no ring on your cell.
- [ ] Describe a rule: it has only met a pretend model. Try one with the real Google key and read the form (`worker/src/describe.js`).
- [ ] Call back: the cell rings, pressing 1 connects, the other phone shows the business number, and the cell's voicemail never connects anyone.
- [ ] Pressing 0 while the assistant talks rings Matthew.
- [ ] A reminder email arriving at 3 PM from the uploaded Worker.
- [ ] The cost estimate: after the first real calls, compare the Business line screen with the Twilio and Google bills. How often Google reports usage during a call is a guess until then (`reportedCost` in `worker/src/prices.js`).
- [ ] The stall watchdog's timing (nudge after 6 quiet seconds, ring Matthew 5 seconds later).

## Finished

- 5.9: a caller rule for exact numbers can press a key to accept a collect call, within daily and monthly limits that count every accepted call (`worker/src/collect.js`, `migrations/0010_collect.sql`). Unlisted collect calls get voicemail. Pretend Twilio receives the key; you read the recording aloud. Tested with pretend calls in `npm test` (Dec 22, 2026)
- 5.8: a topic picker above the inbox (tab counts follow it), and search finds calls by topic name (`worker/src/inbox.js`, `search.js`). No migration. Tested with pretend calls in `npm test` and a browser with made-up data (Dec 22, 2026)
- 5.7: topics. A Topics tab (name, how to recognize it, and facts and questions that go with the draft), `set_topic` on calls, a "Tag the call with" choice on caller rules, and tags he can add or remove on any call (`worker/src/topics.js`, `migrations/0009_topics.sql`). Tested with pretend calls in `npm test` and a local browser. Whether the real voice tags well is unproven (Dec 22, 2026)
- 5.6: "Describe a rule" on the Caller rules tab. A text model (`TEXT_MODEL`) fills in the rule form; nothing is saved until Matthew saves the draft. Phone numbers are never sent to the model. 20 a day, counted in the monthly estimate (`worker/src/describe.js`). Tested with a pretend model in `npm test` and a local browser (Dec 22, 2026)
- 5.5: Caller rules tab on the Assistant screen: add, reorder, turn off, groups, "Try a number" (`explain` in `worker/src/rules.js`), "Make a rule for this caller" on a conversation, and "Number verified" on the transcript (`migrations/0008_verified.sql`). Rules are saved and published with the rest of the draft. Tested with pretend calls in `npm test` and a local browser (Dec 22, 2026)
- 5.4: caller rules on the server (`worker/src/rules.js`, saved in each version under `rules` and `groups`). The rule is picked when the call arrives and kept for the call; it shows on the transcript screen (`migrations/0007_rules.sql`). Topic tags wait for 5.7, key-press accepting for 5.9. Tested with pretend calls in `npm test` (Dec 22, 2026)
- 5.3: facts, questions and Matthew's own instructions on the Assistant screen. Answers are saved by question (`migrations/0006_answers.sql`) and show on the message card, in the call email and in search. Tested with pretend calls in `npm test` and the screen in a local browser. Whether the real voice asks them well is unproven (Dec 22, 2026)
- 5.2: the Assistant screen on the web: voice (with saved samples in `worker/voices`), greeting, how much it says, tone, pauses, his own words, Save draft, Publish, earlier versions. A voice Google refuses gets one retry with `VOICE`; how Google really refuses one is a guess. Tested with pretend calls in `npm test` and a local browser (Dec 22, 2026)
- Off switch on the Business line screen (the `off` setting): callers get voicemail, nothing rings, no assistant time. "Line is off" shows in the header. Tested with pretend calls (Dec 22, 2026)
- 5.1: the setup is saved in versions (one draft, one live, all past ones), with server requests to save, publish and go back under `/api/setup` (`worker/src/setup.js`, `migrations/0005_versions.sql`). A call reads the live one once; with no database it uses `profile.js`. Also fixed issue #15. Tested with pretend calls in `npm test` (Dec 22, 2026)
- 2.8: "Call back" on a conversation rings Matthew's cell, then connects after a press of 1 (`worker/src/callback.js`). One at a time, US and Canada only, 30 minutes at most. Tested with pretend Twilio in `npm test` (Dec 22, 2026)
- 2.6: Business line screen (the "M" circle): this month's estimate, limits, blocked numbers, transcripts kept, data download (`worker/src/line.js`, `prices.js`, `migrations/0004_blocked.sql`). Tested with made-up calls in `npm test` and a local browser (Dec 22, 2026)
- Plan for the flexible assistant: phase 5 rewritten and moved ahead of Android, design in `docs/ASSISTANT.md`. Matthew picked the voice `en-us-varo`. It is set in `worker/wrangler.jsonc` and needs an upload (Dec 21, 2026)
- 2.5: search across names, numbers, messages, transcripts and notes (`worker/src/search.js`, `worker/migrations/0003_search.sql`). Numbers read out as words are found by their digits. Texts are a new source in the same index. Tested with made-up calls in `npm test` and a local browser (Dec 22, 2026)
- 2.4: transcript screen, Done and Reopen per request, and "Remind me at 3" (an email to Matthew at 3 PM Central, `worker/src/reminders.js`). The every-minute cron sends them. Tested with made-up calls in `npm test` and a local browser (Dec 21, 2026)
- 2.3: the web inbox (All, Needs you, Missed, one conversation per number) in `worker/src/inbox.js` and `page.html`. Look: "Direction" in `docs/DESIGN.md` (Matthew asked for a modern, utilitarian AI product he could sell; ask Codex for design feedback on screens). Tested with made-up calls in a local browser (Dec 21, 2026)
- 1.1, 1.2 and 2.1: starter, pressing 0, and every call saved to a D1 database (`worker/migrations`, `store.js`) (Dec 21, 2026)
- 2.2: sign-in with an emailed code, a session per device, sign out everywhere (`worker/src/signin.js`, `page.html`). Works in a real browser through a local copy of the forwarder. 71 of 71 checks pass, plus the pretend Twilio ones (Dec 21, 2026)
## Cloudflare

- Address: https://fd.consult-matt.com (Twilio webhook: POST `/voice`). It answers from outside; live audio through it is unproven. Fallback: https://frontdesk.md-inventory.workers.dev.
- DNS stays at Hostinger. `fd` points at the Pages project `frontdesk-door`, whose only code is `worker/door/_worker.js`.
- The Worker there runs `main` at 05a3b04 (5.1 and the off switch, migration 0005 applied; checked by hash, Dec 22). 5.2 is not uploaded yet. Uploads are manual until plan 2.7. Not yet proven there: a call saving to the live database, or a real call back.
- The next upload needs: first apply `worker/migrations/0006_answers.sql`, then `0007_rules.sql`, then `0008_verified.sql`, then `0009_topics.sql`, then `0010_collect.sql`, to the database (the new code can't save calls or messages without them), then every file in `worker/src` (`rules.js`, `describe.js`, `topics.js` and `collect.js` are new) with the `TEXT_MODEL` setting. No new secrets or Durable Object class. Voice samples aren't uploaded: the Worker reads them from `main` on GitHub, so they stop playing if the repository is made private.

## Learned the hard way

- Settings, blocked numbers and running costs live in one Durable Object named `line:consult-matt`, so uploads don't undo them. Values in `wrangler.jsonc` are only where they start.
- Each assistant call sets aside the most it could cost, then swaps in the real estimate when it ends. The assistant pauses when there isn't room for one more. If the settings can't be read, no paid time starts.
- At a limit, Matthew's cell rings once, then voicemail. Blocked callers go straight to voicemail (a caller always reaches something), with no ring, email or open request. Hidden numbers can't be told apart, so one setting covers them all.
- Search is kept by database triggers. A new searchable table needs its own insert and delete triggers, as in `0003_search.sql`. D1 limits a LIKE pattern to 50 bytes.
- A call's Durable Object can write to the database up to three days later, so deleting a call (not built yet) must clear that object too.
- Twilio rings about 5 seconds longer than the timeout you give it.
- Twilio's free trial blocks live audio and forwarding, so real calls need an upgraded account.
- New web routes go in `signedInApi` in `worker/src/signin.js`, where a session is already required. Anything that changes data must send the page's own `Origin`.
