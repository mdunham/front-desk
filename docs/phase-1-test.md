# Phase 1 test: five calls

About 15 minutes. Call from a **second phone** (a friend's, or a landline). Your cell is the one that rings, so it can't also be the caller.

## Before you start

- [ ] Cloudflare, Worker `frontdesk`, Settings, Variables and Secrets: `TWILIO_AUTH_TOKEN` is your real token, `OWNER_CELL` is your cell as `+1` and ten digits, `OWNER_EMAIL` is your Resend sign-up email.
- [ ] Twilio is upgraded, auto-recharge off, and the number's "A call comes in" is POST `https://frontdesk.md-inventory.workers.dev/voice`.
- [ ] Save the Twilio number in your cell as "Consult Matt line".

Use made-up names and numbers. Check spam for the emails.

## The calls

Calls 1, 2, 3 and 5 begin with your cell ringing for about 18 seconds. **Don't answer** until the assistant picks up (call 5 is different, see below).

**1. Leave a message.** Say you're Pat Sample, you need a quote, call back 620-555-0142. Let it say goodbye.
- [ ] It says it's automated and keeps a transcript.
- [ ] One email, "Message from Pat...", with the right name, number and need.

**2. Interrupt and correct.** Give 620-555-0142 again. While it reads it back, talk over it: "No, the last digit is 3."
- [ ] It stops talking when you do, and reads back 0143.
- [ ] One email, with 0143 under "Call back".

**3. Ask for Matthew, don't pick up.** Say "Can I talk to Matthew?" Ignore your cell (about 20 seconds). At the tone, leave a short voicemail and hang up.
- [ ] You hear "Connecting you now", then later the voicemail prompt. Never your cell's own greeting.
- [ ] Two emails: "Call from..." (or "Message from...") and "Voicemail from..." with a recording link.

**4. Take the call.** This time answer your cell right away and press **1**.
- [ ] Your cell says what the call is before you press 1.
- [ ] You can both hear each other. No email is expected.

**5. Cell voicemail tries to grab it.** Put your cell in airplane mode with Wi-Fi off, then call and say you're Sam Sample and want a call back.
- [ ] The caller hears ringing, then the assistant, within about 30 seconds. **Never your voicemail greeting.**
- [ ] One email, "Message from Sam...".
- [ ] Turn airplane mode off. A junk voicemail on your cell saying "press 1 to take it" is normal.

**Extra, once Claude has updated the Worker:** while the assistant talks, press **0**. Your cell should ring.

## If something's off

| You hear or see | Likely cause |
| --- | --- |
| "An application error has occurred" | `TWILIO_AUTH_TOKEN` or the webhook address is wrong |
| "Sorry, I'm having trouble. Let me ring Matthew." | The voice service failed (Gemini key, model or daily limit) |
| "Sorry, no one can pick up" instead of your cell ringing | `OWNER_CELL` is missing |
| Cell never rings | `OWNER_CELL` is missing or mistyped |
| Call works, no email | `OWNER_EMAIL` isn't your Resend sign-up email |

Tell Claude the call number, the time and what happened. Don't paste keys or phone numbers.
