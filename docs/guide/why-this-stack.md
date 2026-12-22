# Why these parts

What each part does, why it was picked, and what else could have done the job.

**How to read the reasons.** "On record" means the reason was written down when the choice was made, in the plan, the docs or a pull request. "Looking back" means nobody wrote a reason then, and this is a fair explanation given now. Don't tell anyone a "looking back" reason was the thinking at the time.

Prices and limits here were read from each company's own pages on December 20 to 22, 2026, unless it says otherwise.

## The short version

| Part | Choice | The reason in one line |
|---|---|---|
| Phone network | Twilio | Gives our code live audio from a call, and lets it press keys and move calls |
| Server | Cloudflare Workers | Free to start, always on, and can hold a live audio connection |
| One call's memory | Durable Objects | Each call gets its own small server, so calls can't mix |
| Database | Cloudflare D1 | Comes with the Worker, with text search built in |
| Voice | Google Gemini Live | One model listens and talks, at the lowest price compared |
| Email | Resend | One web request sends an email |
| Website | Plain JavaScript in one page | Nothing to build, so an upload is just the files |
| Android app | Kotlin and Jetpack Compose | Android's own tools, needed later for ringing like a phone |
| Web address | A small Cloudflare Pages forwarder | Keeps the website and email at Hostinger untouched |

## Cloudflare Workers, for the server

**What it does.** Answers Twilio's requests, runs the live audio, serves the website and runs the timed jobs.

**On record.** The plan picked Cloudflare's free plan with one Worker, a Durable Object per call and a D1 database. The laptop can be off. Matthew's Hostinger plan "has no server that can carry live calls".

**Looking back, against the others:**

| Instead of | It could work, but |
|---|---|
| Hostinger web hosting | On record: that plan can't carry live calls |
| A rented server (VPS) | Costs money every month from day one, and someone has to patch and restart it |
| AWS Lambda with API Gateway | [Connections last up to 2 hours](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-execution-service-websocket-limits-table.html), so length is fine. But each audio message starts a separate function, so a call's memory has to live in another service. More pieces for the same result |
| Vercel | [Now supports WebSockets](https://vercel.com/docs/functions/websockets), but the connection closes at the function's time limit, and its guide sends you to an outside store for shared memory |

**The catch.** The [free plan](https://developers.cloudflare.com/workers/platform/limits/) allows 100,000 requests a day and 10 milliseconds of computing per request. Waiting on the network doesn't count, and a call is mostly waiting. If real calls cut out, that limit is the first suspect. The $5 a month plan raises it.

## Durable Objects, for each call

**What it does.** A phone call needs one place that holds both connections, Twilio's and Gemini's, and remembers what was said. A Durable Object is that place. The call's ID is its name, so every request about a call lands on the same object.

It also handles one thing at a time. When two devices tap "answer" together, one is first and the other is told so.

**On record.** Settings, blocked numbers and running costs live in one Durable Object rather than in the settings file or the database. An upload can't undo them, calls don't depend on the database, and calls arriving together can't slip past a limit.

**Looking back.** The usual alternative is a server that never restarts, or a shared memory store such as Redis with locks. Both are more to run. The [free plan includes Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) with their built-in storage, up to 100,000 requests a day.

## D1, for the database

**What it does.** Keeps people, calls, messages, transcripts, texts, sign-ins and every version of the assistant's setup.

**On record.** Part of the same Cloudflare choice. Every table carries a business ID, so more customers can be added without starting over.

**Looking back.** D1 is SQLite, a small and very widely used database. Search uses its built-in text index, so there is no search service to pay for. Postgres, on a service such as Supabase, does more, but it is a second company, a second bill and a trip across the internet on each request. One business's calls don't need it.

**The catch.** The free plan limits how much one request may do. So saving a call sends its lists as single statements, and the data download comes in pieces of 1,000 rows.

## Twilio, for the phone network

**What it does.** Owns the phone number, rings phones, records voicemail, and streams a call's audio to our server.

**On record.** The starter code this project began from already used Twilio, and nobody wrote down a comparison.

**Looking back.** What this project leans on is [Media Streams](https://www.twilio.com/docs/voice/media-streams/websocket-messages): live audio in both directions, plus messages to press keypad tones and to report when a sound has finished playing. Pressing a key to accept a call depends on that tone message, which Twilio [added in December 2026](https://www.twilio.com/en-us/changelog/media-streams-now-supports-sending-dtmf-tones-to-a-call). Other phone companies for developers, such as Telnyx, Vonage and SignalWire, were not compared.

**Why not Twilio's own AI product?** Looking back: ConversationRelay turns speech to text and back for you, at [$0.07 a minute](https://www.twilio.com/en-us/voice/pricing/us) before the language model. Raw audio is $0.0044 a minute. Gemini hears the caller's actual voice rather than a transcript of it. The price is that we wrote the audio handling ourselves (see [The voice](voice.md)).

**The catch.** The free trial blocks live audio and forwarding, so real calls need a paid account.

## Gemini Live, for the voice

**What it does.** One model that listens, thinks and talks. There is no separate speech-to-text, language model and text-to-speech to connect.

**On record,** from [`ASSISTANT.md`](../ASSISTANT.md):

| Service | Rough cost a minute, before Twilio | What switching would take |
|---|---|---|
| Gemini Live | About $0.02 | Nothing, it's what we use |
| OpenAI realtime | $0.06 to $0.11, by a third party's estimate | A second voice connection |
| ElevenLabs agents | $0.08 plus the language model | The largest rebuild |

Matthew listened to five Gemini voices and picked `en-us-varo`, described as 36, Northwest and laid back.

**The catch.** With Google's billing off, Google may use what callers say to improve its products, so billing goes on before real callers. If Gemini fails during a call, the server rings Matthew instead. It never leaves the caller in silence.

**A second, cheaper model** (`gemini-3.5-flash-lite`) does the written jobs: filling in a rule from a description, finding the fact to fix, and answering typed tests. Those don't need a voice.

## Resend, for email

**What it does.** Sends call notes, sign-in codes and 3 PM reminders, all to Matthew.

**Looking back.** No reason was recorded. It takes one web request and no library, and its free allowance of 100 emails a day is enough for one person. SendGrid, Postmark or Amazon SES would do the same job. The code that calls it is one 10-line function in `index.js`, so changing later is easy.

## Signing in with an emailed code

**What it does.** There is one user, so there are no accounts and no password. A code goes to Matthew's email.

**On record.** Only Matthew signs in, by emailed code, and each device can be signed out.

**Looking back.** No password means none to steal, reuse or forget. Google sign-in would work too, but adds a company and a setup screen to maintain for one person. When this is sold to others, sign-in has to be rebuilt for many users either way.

## Plain JavaScript, for the server and the website

**On record.** The plan said TypeScript. The pull request that built the inbox (PR 8) stayed with plain JavaScript to avoid a build step on manual uploads. The website is served by the same Worker so sign-in stays simple.

**Looking back.** The whole website is one file, `page.html`, with no framework. It opens fast, nothing in it goes out of date, and the server has no outside code in it at all. React would make a large screen easier to organize. This page has grown to about 1,600 lines, so that trade is worth another look if it keeps growing.

**What it costs us.** No type checker catches a misspelled name before it runs. The tests have to.

## Kotlin and Compose, for the Android app

**On record.** The plan chose a native app, installed straight on the phone and not through Google Play. Claude builds it in its cloud workspace because Matthew's laptop has two cores. GitHub's build service was dropped because it doesn't run on this account.

**Looking back:**

| Instead of | The trade |
|---|---|
| React Native or Flutter | One app for iPhone and Android. But ringing like a real phone call uses Android's own calling features, and those are easiest to reach from Kotlin. There is no iPhone to support |
| The website added to the home screen | Already works for reading messages. It can't ring reliably when closed |
| Google Play | Reviews, a developer account and a public listing, for an app one person uses |

**The catch.** Ringing isn't built yet. It needs a Firebase project for push messages (plan item 3.2). Until then the app checks for new messages about every 15 minutes.

## The forwarder at fd.consult-matt.com

**On record.** A Worker can only use its own web address if Cloudflare runs the whole domain's DNS. The website, email and DNS stay at Hostinger. A Cloudflare Pages project can use a single subdomain instead. So `fd` points at a Pages project whose only code passes each request to the Worker.

**The catch.** It is one more step for live audio to pass through, and that is not yet proven with a real call. If a test call has no sound, look here first.

## Uploading by hand

**On record.** GitHub Actions doesn't run on this account, so tests run in Claude's workspace and uploads are done by hand. Plan item 2.7 would let Cloudflare upload from GitHub by itself.

## What it all costs

Before any calls: $1.15 a month for the phone number. Everything else starts free.

For a 2-minute call the assistant answers after ringing Matthew's cell with no pickup, the Twilio part comes to about 3 cents. The Gemini part should be about 4 cents at $0.02 a minute. Neither has been checked against a real bill. The website's own estimate is higher on purpose (see [Data, sign-in and costs](data-and-security.md)).

## If you were starting again

Two choices would be the hardest to undo:

- **Durable Objects** exist only at Cloudflare. Moving means rebuilding how a call is held in memory.
- **The audio handling** is written for Twilio on one side and Gemini on the other. Changing either means rewriting one side of it, `voice.js` and part of the `Call` class.

The rest is ordinary. The database is SQLite, the website is one HTML file, and the email service is one function.
