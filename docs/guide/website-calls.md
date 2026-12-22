# Calls from the website

A button on consult-matt.com that lets a visitor talk to Matthew from their browser, with no phone and no Twilio. The code is `worker/src/webcall.js` and the parts of the `Call` object marked `web`.

**Where it stands:** the server side and the page visitors see are built, and tested with pretend calls in a real browser with a pretend microphone. Answering from Front Desk and the button itself come next (plan phase 8). It is off until Matthew turns it on, with "Website calls" on the Business line screen.

## The simple version

1. The visitor presses the button and allows the microphone.
2. The server checks the limits, then the assistant answers. It says it's automated and keeps a transcript, like on a phone call.
3. The call lands in the inbox as "Website visitor", with its transcript and message, and Matthew gets the usual email.
4. If nobody can talk, or the call breaks, the visitor can leave a written message instead.

## The page visitors see

`worker/src/call.html`, at fd.consult-matt.com/call. The button on consult-matt.com will open it in a small window, so the call keeps going while the visitor moves around the site. It also means that site needs no change except the button: its own settings block the microphone, and they can stay that way. The page uses that site's colors, because that's where the visitor came from.

- **Before the call** it says that an AI assistant may answer, that it runs on Google's AI, and that the words are written down.
- **During the call** it shows the time, Mute, Hang up and the words as they are said, which also helps someone who can't hear well.
- **It never leaves a visitor waiting.** If the microphone is refused, nobody can talk, no voice comes within 15 seconds, or the connection drops, it says so and offers the message form.
- **Write a message instead** never starts the assistant. It shows in the inbox as "Website message".

It is the only Front Desk page that opens without signing in. It has no keys in it, and it can't be put inside another site's page.

## How the sound travels

The browser opens a WebSocket straight to the call's own Durable Object. It sends the microphone at 16 kHz and gets the voice back at 24 kHz. Those are Gemini's own formats, so it sounds clearer than a phone call and nothing is converted on the way.

Everything else on that connection uses the same messages Twilio uses ("clear", "mark"), so the turn taking, the stall watchdog and the goodbye are the same code as for a phone call.

**Why not browser-to-browser calling (WebRTC)?** It would be a little quicker, but it needs a relay for visitors whose network blocks direct connections, and Cloudflare charges for its relay past a free amount. It also takes the server out of the middle, where the time limit is kept and where a call can pass between Matthew and the assistant. The WebSocket fits in Cloudflare's free plan: at 25 pieces of sound a second, one side of a five-minute call counts as about 375 of the 100,000 requests allowed each day (checked December 22, 2026). The catch is that a poor connection causes gaps, not a drop in quality.

## Starting a call

| Address | What it does |
|---|---|
| `GET /call` | The page |
| `POST /web/call` | Counts the visitor, saves the call, checks everything below, and starts the voice. Gives back the way in, or why nobody can talk |
| `/media/<call>/<code>` | The live sound. The code is made the same way as for a phone call, and works only for that call. It is refused unless the checks passed and the voice was started, so a visitor who may only leave a message can't talk |
| `POST /web/message` | A written message, one for each call |

Only a page served by Front Desk can use these. That stops other websites, not someone writing their own program, so the limits are what protect the bill.

## Limits

| Limit | Amount |
|---|---|
| Presses of the button | 5 a day for one visitor, 40 for everyone |
| Calls the assistant takes | 10 a day, 2 at once |
| Length | 5 minutes, or the Business line setting if that's shorter |
| Sound | No faster than real time, and 15 seconds of nothing ends the call |

These come on top of the limits for every call: the monthly money limit and the assistant calls a day. Ten a day keeps strangers from using up what phone callers need. The line's off switch stops them too, and so does "only ring me" for now.

**Blocking.** A visitor has no phone number. The server keeps a scrambled form of their internet address, made with a secret, and never the address. That's what the limits count and what a block applies to. Someone who changes networks looks like a new visitor. A blocked visitor is told nobody can talk right now, and a message they leave is kept without an email.

## What is different from a phone call

- **No caller ID.** The assistant asks for a phone number or an email address.
- **Caller rules don't apply,** because they go by phone number. A rule for hidden numbers doesn't count either.
- **No phone charge.** Only the assistant's time is counted.
- **Asking for Matthew** can't ring him yet, so the assistant offers to take a message. That has to change before the button goes on the site (plan 8.3).
- **Take over, Hand off and Call back** need a phone, so they don't work on these calls.
