# Status

Keep this under 60 lines. Replace old lines instead of adding to them.

**Phase:** 2, the inbox on the web (phase 1 waits on 1.4, which needs Matthew)
**Next item:** 2.2

## Waiting on Matthew

- [ ] Upgrade Twilio (auto-recharge off) and buy one 620 number. Set "A call comes in" to POST `https://fd.consult-matt.com/voice`.
- [ ] Then run the five calls in `docs/phase-1-test.md`.
- [ ] Clear the billing issue on your GitHub account (github.com, Settings, Billing), so tests can run on pull requests.

## Needs a real phone

- [ ] Everything. Nothing here has taken a real call yet.
- [ ] Pressing 0 while the assistant talks rings Matthew.
- [ ] The stall watchdog's timing (nudge after 6 quiet seconds, ring Matthew 5 seconds later).

## Finished

- Starter code: 1.1: starter merged (PR #1) with Codex's four findings fixed. 31 of 31 pretend-call tests pass (Dec 21, 2026)
- 1.2: pressing 0 during the assistant's part rings Matthew. 35 of 35 tests pass (Dec 21, 2026)
- 2.1: every call, message, voicemail and transcript is saved to a D1 database (`worker/migrations`, `worker/src/store.js`). 47 of 47 tests pass (Dec 21, 2026)
- 1.3: phone test script in `docs/phase-1-test.md` (Dec 21, 2026)
- Extra, not in the plan: pretend Twilio (`npm run call`, see `worker/pretend-twilio/README.md`) to talk to the assistant from a laptop. Its 19 checks pass with a stand-in voice. Not yet tried with the real Gemini voice or on Windows, and it proves nothing about the phone network (Dec 21, 2026)

## Cloudflare

- Address: https://fd.consult-matt.com (Twilio webhook: POST `/voice`). It answers from outside; live audio through it is unproven. Fallback: https://frontdesk.md-inventory.workers.dev.
- DNS stays at Hostinger. `fd` points at the Pages project `frontdesk-door`, whose only code is `worker/door/_worker.js`.
- All private values are set. Uploads are manual until plan 2.7, and the uploaded copy has items up to 1.2.
- The next upload needs: `worker/migrations` applied to the D1 database `frontdesk`, the `DB` binding, and the daily cron from `worker/wrangler.jsonc`. Without `DB`, calls still work but nothing is saved.

## Open problem

- GitHub Actions: no `test` run can start. GitHub says "account is locked due to a billing issue". Run `npm test` yourself before merging.

## Learned the hard way

- A call's Durable Object can write to the database up to three days later, so deleting a call (2.4) must clear that object too.
- Twilio rings about 5 seconds longer than the timeout you give it.
- Twilio's free trial blocks live audio and forwarding, so real calls need an upgraded account.
