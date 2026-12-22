# The website and the Android app

Two screens for the same thing. Both ask the server, and neither decides anything on its own.

## The simple version

The website and the app show the same calls and settings, with the same sign-in. When you tap a button, it asks the server. The screen shows the change only after the server confirms it. So two devices can't disagree for long, and a tap that didn't get through doesn't look like it did.

## What each can do

| | Website | App |
|---|---|---|
| Inbox, search, transcripts, Done, Remind me at 3 | Yes | Yes |
| Turn the line on and off, and who answers | Yes | Yes |
| Set up the assistant, test it, talk to it | Yes | Yes |
| Live words, take over, hand off | Yes | Yes |
| Website calls: ring when a visitor asks for him, and talk | Yes, while a page is open | Yes, while the app is open |
| Notes on a call, and "After your call" | Yes | Yes |
| Call back | Yes | No |
| Read texts that come in | Yes | Yes |
| See texts you sent, and send them (sending is off for now) | Yes | Yes |
| Used and left: the month's estimate, Twilio balance, Google requests | Yes | Yes |
| Limits, Google's daily limits, blocked numbers, cost breakdown, download | Yes | No |
| Make a rule from a conversation | Yes | No |
| Change the topic on a call, or show one topic only | Yes | No |
| Alerts about new messages | No | Yes, every 15 minutes or so |
| Ring for a phone call | Not yet | Not yet |

## The addresses they use

Both use the same ones, all in `signin.js`.

| Address | For |
|---|---|
| `/api/code`, `/api/session`, `/api/devices` | Signing in and out |
| `/api/inbox`, `/api/conversations/...`, `/api/calls/...`, `/api/messages/.../done` | Reading and finishing calls |
| `/api/search` | Search |
| `/api/live` | Calls going on now, and calls Matthew just finished |
| `/api/calls/.../takeover`, `/handoff`, `/ring`, `/reminder`, `/note` | Acting on a call |
| `/api/line`, `/api/line/blocked`, `/api/line/favorites` | The Business line screen |
| `/api/usage` | The Used and left meters, and Google's daily limits. The server writes the words, so both screens say the same |
| `/api/setup/...`, `/api/topics` | The Assistant screen |
| `/api/setup/talk` | A WebSocket for Talk to the draft |
| `/api/voices/...`, `/api/download/...` | Voice samples, and your data |

## After your call, and notes

The calls Matthew takes himself aren't transcribed. His own note is the only record of what was said.

When he hangs up, "After your call" comes up by itself on the website, and in the app the next time he opens it. It shows what that caller still has open, each with **Done** and **Email me at 3 PM**, and a box for a note. It goes away when he saves a note or closes it. Any call in a conversation also has **Add a note**.

How it works (`notes.js`):

- **The server says which calls just ended**, in the answer to `/api/live`: calls Matthew took, or made with Call back and got an answer, ended in the last 30 minutes, with no note yet. The screens don't have to be open during the call to know about it, which matters because he is on his phone at the time. A call he handed to the assistant isn't included.
- **An old screen can't wipe out a newer note.** Each save says which note it started from. If the note has changed since, the server refuses, the screen shows what it says now, and pressing Save again replaces it.
- **Half-written notes are kept** through a dropped connection, a reload or closing the app, and are cleared at sign-out. The app keeps them in its private storage. The website keeps them until the tab closes.
- **Notes are searchable**, phone numbers included, and can be up to 2,000 letters.

After a **Call back** nobody answered, it doesn't come up, because there was no conversation. The call is in the history as "You called, no answer", and a note can still be added there. The design also had a "Couldn't reach her" choice, which isn't built.

## The website

One file, `worker/src/page.html`, holds the page, its styles and its code. There is no framework and nothing to build. The Worker sends it for `/`.

- **Screens** are sections of the page. The part of the address after `#` picks one: `#line`, `#assistant`, `#p12` for a conversation.
- **`ask`** is the one function that talks to the server. Reading gives up after 20 seconds. A change is never cut off, because it may have gone through.
- **`make`** builds what's on screen. It sets text as text, never as code, so a caller's name can't run anything.
- **`busy`** stops a second tap while the first is still going.
- **It refreshes** every 30 seconds. During a call, the live words refresh every 2 seconds. It stops when the page is hidden.
- **With a poor signal** it keeps what it had and says when that was last updated.

## The Android app

Kotlin, with screens made in Jetpack Compose. It is in `android/app/src/main/java/com/consultmatt/frontdesk/`.

| File | Its job |
|---|---|
| `MainActivity.kt` | Starts the app, and keeps the sign-in on the phone |
| `Api.kt` | Every request to the server |
| `Screens.kt` | Moving between screens, sign-in, inbox and Business line |
| `Inbox.kt`, `History.kt`, `HistoryScreen.kt` | Calls, conversations and transcripts |
| `Search.kt`, `Live.kt`, `LiveScreen.kt`, `WhoScreen.kt` | Search, live words, and who answers |
| `Setup.kt`, `SetupScreen.kt` | The Assistant tab, drafts and publishing |
| `Rules.kt`, `RulesScreen.kt`, `Topics.kt`, `TopicsScreen.kt` | Caller rules and topics |
| `FixScreen.kt`, `Talk.kt`, `TalkScreen.kt`, `PhoneSound.kt` | Fix this, and talking to the draft |
| `WebCalls.kt`, `WebCallScreen.kt`, `CallSound.kt`, `OnCall.kt` | [Website calls](website-calls.md#in-the-android-app): the connection, the screen, the sound and ringtone, and staying on a call in the background |
| `Notes.kt`, `NoteScreen.kt` | Notes, half-written ones, and After your call |
| `Texts.kt`, `TextScreen.kt` | Texts you sent, half-written ones, and the sending box |
| `Alerts.kt` | Notices about new messages |
| `Usage.kt` | Reads the Used and left meters. `Screens.kt` draws them |

Most features come in pairs. One file reads what the server sent and has no screen in it, so it can be tested on a computer. The other draws it.

- **Sign-in** uses the same emailed code and the same kind of session as the website. The phone keeps it in the app's private storage and leaves it out of phone backups.
- **Alerts** use Android's own job scheduler, which won't check more often than every 15 minutes. Samsung may delay it further. A locked screen shows who, and not what they said. Instant alerts need push messages (plan item 3.2).
- **Texts.** The sending box sits under a conversation, and only while the server says that person can be texted. So it's missing while texting is off, after they text STOP, and for blocked numbers. The app gives each text an id and saves it on the phone before sending. If the answer never comes, pressing Send again uses the same id, and the server sends it once. The app never sends again by itself. Android may repeat a request when the connection drops, and the id covers that too. Half-written texts stay on the phone until you send them or sign out.
- **An older server.** If the app is newer than what's uploaded, a screen that needs something missing says so instead of crashing.
- **It has one outside library beyond Android's own:** OkHttp, because Android has no built-in WebSocket, and website calls and Talk to the draft need one.

It runs on Android 10 and newer.
