# Calls and chats from the website

A button on consult-matt.com that lets a visitor talk to Matthew's assistant from their browser, by typing or by voice, with no phone and no Twilio. The code is `worker/src/chat.js` (the text chat), `worker/src/webcall.js` (starting a chat or a call), `worker/src/webring.js` (ringing Matthew and joining the two browsers) and the parts of the `Call` object marked `web`.

**Where it stands:** the server, the page visitors see, the text chat, and answering on the Front Desk website and in the Android app are built, and tested with pretend calls between two real browsers with pretend microphones. Matthew has had one real call with the assistant from his phone's browser (December 22, 2026). The button and the chat went live the same evening, and a test chat with the real model answered well. Answering and taking over haven't been tried for real. "Website calls and chats" is the switch, on the Business line screen.

## The simple version

The button opens a [text chat](#the-text-chat). **Call instead** switches to a call, and the assistant on the call knows what was typed. A call goes like this:

1. The visitor presses **Call instead** and allows the microphone.
2. The server checks the limits, then the assistant answers right away. It says it's automated and keeps a transcript, like on a phone call.
3. Matthew can watch the words live and take over. If the visitor asks for him, any screen where Front Desk is open and signed in rings, and he can answer there.
4. The call lands in the inbox as "Website visitor", with its transcript and message, and Matthew gets the usual email.
5. If nobody can talk, or the call breaks, the visitor can leave a written message instead.

## The page visitors see

`worker/src/call.html`, at fd.consult-matt.com/call. The button on consult-matt.com will open it in a small window, so the call keeps going while the visitor moves around the site. It also means that site needs no change except the button: its own settings block the microphone, and they can stay that way. The page uses that site's colors, because that's where the visitor came from.

- **Before the call** it says that an AI assistant answers, that it runs on Google's AI, and that the words are written down.
- **While Matthew's screens ring** it plays a ringing sound.
- **During the call** it says who they are talking with, and shows the time, Mute, Hang up and the words as they are said, which also helps someone who can't hear well.
- **It never leaves a visitor waiting.** If the microphone is refused, nobody can talk, no voice comes within 15 seconds of the assistant's turn, or the connection drops, it says so and offers the message form.
- **Write a message instead** never starts the assistant. It shows in the inbox as "Website message".

It is the only Front Desk page that opens without signing in. It has no keys in it, and it can't be put inside another site's page.

## The text chat

Matthew asked on December 22, 2026 for "the same similar type of AI, but with text messaging". So a chat uses the published setup: the same facts, questions, topics and own instructions as a call. The greeting is a fixed one, because "thanks for calling" doesn't suit a chat: *"Hi, I'm Matthew's automated assistant, and I keep a transcript for him. How can I help?"*

- **It starts with the first message,** so someone who only opens the page isn't counted and costs nothing.
- **It takes messages** the way it does on a call, up to three in one chat. It reads the details back first, and the same message given twice is saved once. After that the page opens the message form.
- **Asking for Matthew:** he can't join a chat. The assistant says so and the page offers **Call and ask for Matthew**. On that call, asking for him rings his open screens.
- **In the inbox** it says "Website chat", with the transcript and any message.
- **One email** comes when the chat has been quiet for 10 minutes, or a minute after the visitor closes the page or says goodbye. An urgent message is emailed at once. A visitor can carry on after that, and then a second email follows.
- **When it can't answer,** the page says so and what the visitor wrote is kept for Matthew. When the chat is off or at a limit, the message form opens with their words already in it.
- A chat isn't shown as a live call, and Matthew can't type in it.

**How a reply is made.** The page sends the words to `POST /web/chat`. The server sends the whole conversation to `gemini-3.5-flash-lite`, the text model the other written tools use, and gets a small form back: the reply, and whether to save a message, offer a call or end. One form means one request to Google for each reply. The usual way, where the model asks for a tool and waits for the answer, would take two and use up the free allowance twice as fast. The server checks the form, and a reply that promises a message without giving one is thrown away.

**Google's allowance.** Google counts requests for the whole project, a minute and a day, and its rate limits page gives no numbers. It says to look in AI Studio. Two outside sources report 15 a minute and 500 a day for this model on the free plan (checked December 22, 2026, not confirmed by Google). A chat of ten messages uses ten. Chats stop at 200 a day, so there is room left for Matthew's own tools. The voice has its own, separate allowance.

## Answering on the Front Desk website

Every signed-in Front Desk page keeps one connection open that says when a visitor has asked for him. A dark card comes up on any screen of the site, with a ring, **Answer** and **Can't talk now**. If the page is in the background, the tab's title flashes and the browser shows an alert.

**Answer on this device**, on the Business line screen, asks for the microphone and alerts ahead of time and plays the ring. Do it once on each computer. A browser won't let a page make sound until it has been clicked once, so a page that was just reloaded in the background shows the call without a sound.

**The assistant always answers first,** at once and with no ringing, whatever "Who answers" says for phone calls. Matthew chose this on December 22, 2026: he wants the assistant between him and anyone on the website. So a limit, or an assistant that breaks, leads to the message form and never straight to him.

**Asking for Matthew** during the call rings the open screens for the usual ring time. If he doesn't answer, or presses **Can't talk now**, the visitor gets the message form. With no screen open, the assistant says he can't be connected and takes a message. His cell never rings for these, because that takes Twilio.

**One at a time.** Matthew can be on one website call at a time, whichever pages or devices he has open. Two would both hear him. The server keeps this, not the page: a second Answer or Take over is refused with "You're already on another website call", and that visitor keeps ringing or stays with the assistant. The hold is renewed every 10 seconds while he talks. If it can't be renewed for 45, his call ends and the visitor can leave a message, because after 60 another visitor could be put through to him. Signing a device out ends the call it is on.

**Taking over.** A website call shows as a live call with its words, like a phone call, and nothing rings. **Take over the call** connects Matthew from the page he's on, a phone's browser too. There is no cell and no key to press:

1. His browser connects with the microphone. The assistant stops and says he's joining.
2. Once the visitor has heard that, he's on, and the assistant is off. It takes 5 seconds at most, even if the assistant says nothing.
3. If he goes away before he's on, the assistant says he couldn't join and carries on. After that, a dropped connection gives the visitor the message form.

The live card can take up to 6 seconds to show a new call, and only shows while the page is in view.

**One winner.** The referee that settles phone calls settles these, so two screens can't both get a visitor and a late tap is told what happened. The server decides when the ringing ends.

**A connection that dies quietly.** The server tells the visitor's page it is there every 4 seconds. After 15 without a word, the page shows the message form.

**While he's on a call** the server passes the sound straight across, both ways. Nothing is written down or sent to Google, and no assistant time is used. It ends when either side hangs up, when one side sends nothing for 15 seconds, or after an hour. If his connection drops, the visitor is offered the message form. Afterwards it's in the inbox as a call he took, and After your call asks for a note.

**Why a connection that stays open?** Asking the server every few seconds only works while the page is in view, and would be too slow to ring. The connection uses Cloudflare's sleeping WebSockets: the server sleeps while nothing happens, so an open page costs next to nothing. A page says hello every 25 seconds, and one that has gone quiet for two and a half minutes doesn't count as open.

## In the Android app

While the app is on screen, it works like an open Front Desk page. A website call shows as live with its words and nothing rings. **Take over the call** connects Matthew with the phone's microphone and speaker. If the visitor asks for him, the phone rings, with **Answer** and **Can't talk now** and what was said so far. The code is `WebCalls.kt`, and it uses the same addresses as the website.

- **The app has to be open.** With it closed or the screen off, it doesn't count as a screen that can ring. Ringing it then needs push messages (plan 3.2).
- **The ring** is the phone's own ringtone at its ring volume, so a silenced phone only shows it.
- **Sound** comes from a headset if one is connected, with a button to switch, and from the loudspeaker otherwise. It never uses the earpiece, because a cheek on the screen could hang up.
- **Leaving the app during a call** doesn't end it. A notice stays up, with **Hang up** on it. Android calls this a foreground service, and without it the microphone goes silent when another app opens. Swiping the app away hangs up.
- **Answering an ordinary phone call** during one silences the microphone, so the visitor hears nothing until he comes back.
- **A slow connection** skips sound instead of falling behind.
- **The microphone comes first.** If it can't be used, the app says so, and the ring or the assistant carries on.

**Blocking.** Open the call in the inbox and press **Block this visitor**.

## How the sound travels

The browser opens a WebSocket straight to the call's own Durable Object. It sends the microphone at 16 kHz and gets the voice back at 24 kHz. Those are Gemini's own formats, so it sounds clearer than a phone call and nothing is converted on the way. When Matthew has the call, each side hears the other at 16 kHz.

Everything else on that connection uses the same messages Twilio uses ("clear", "mark"), so the turn taking, the stall watchdog and the goodbye are the same code as for a phone call.

**Why not browser-to-browser calling (WebRTC)?** It would be a little quicker, but it needs a relay for visitors whose network blocks direct connections, and Cloudflare charges for its relay past a free amount. It also takes the server out of the middle, where the time limit is kept and where a call can pass between Matthew and the assistant. The WebSocket fits in Cloudflare's free plan: at 25 pieces of sound a second, one side of a five-minute call counts as about 375, and an hour with Matthew as about 9,000, of the 100,000 requests allowed each day (checked December 22, 2026). The catch is that a poor connection causes gaps, not a drop in quality.

## Starting a call

| Address | What it does |
|---|---|
| `GET /call` | The page |
| `POST /web/call` | Counts the visitor, saves the call, checks everything below, and starts the voice. Gives back the way in, or why nobody can talk |
| `/media/<call>/<code>` | The live sound. The code is made the same way as for a phone call, and works only for that call. The code itself doesn't expire, so the server refuses it once the assistant's turn is over or the call is forgotten. It is refused unless the checks passed and the voice was started, so a visitor who may only leave a message can't talk |
| `POST /web/chat` | One typed message and the assistant's reply. The first starts the chat and gives back its key |
| `POST /web/message` | A written message, one for each call |
| `/api/screen` | A signed-in page waiting for calls. Closed when that device is signed out |
| `/api/calls/<call>/talk` | Matthew answering. Signed in only |

Only a page served by Front Desk can use these. That stops other websites, not someone writing their own program, so the limits are what protect the bill.

## Limits

| Limit | Amount |
|---|---|
| Presses of the button | 5 a day for one visitor, 40 for everyone |
| Calls the assistant takes | 10 a day, 2 at once |
| Length | With the assistant, 5 minutes, or the Business line setting if that's shorter. With Matthew, an hour |
| Chats | 5 a day for one visitor, 40 for everyone |
| Replies in chats | 30 in one chat, 60 a day for one visitor, 200 for everyone. A message is 500 letters at most |
| Sound | No faster than real time, and 15 seconds of nothing ends the call |

These come on top of the limits for every call: the monthly money limit and the assistant calls a day. Ten a day keeps strangers from using up what phone callers need. The line's off switch stops them too. Calls Matthew answers don't count toward the assistant's limits.

**Blocking.** A visitor has no phone number. The server keeps a scrambled form of their internet address, made with a secret, and never the address. That's what the limits count and what a block applies to. Someone who changes networks looks like a new visitor. A blocked visitor is told nobody can talk right now, and a message they leave is kept without an email.

## What is different from a phone call

- **No caller ID.** The assistant asks for a phone number or an email address.
- **Caller rules don't apply,** because they go by phone number. A rule for hidden numbers doesn't count either.
- **No phone charge.** Only the assistant's time is counted.
- **Asking for Matthew** rings open Front Desk screens, never his cell.
- **Take over** connects his browser or the Android app, not his cell.
- **Hand off and Call back** go through Twilio, so they aren't offered.
