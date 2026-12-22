# The design

Each screen is a small HTML file in `docs/design/`. It has the exact colors, sizes and words, so read the file instead of guessing. Names, numbers and costs in them are made up. The files don't run on their own; read them as source.

## Direction

A smart assistant product that could be sold, built first for one person. Modern and utilitarian: the information is the design. The assistant's work (what was asked, who to call back, when) is the most readable thing on the screen. No decoration, stock art or made-up AI sparkle.

On the web: 64px header, 376px conversation list, detail column no wider than 680px on `#FAFAF9`. Cards are white with a 1px line and 14px corners; buttons and segmented filters have 12px corners. A card for the assistant's work has a blue edge, a blue fade at the top and the small waveform mark, and lists caller details as label and value. "Needs you" and "Urgent" are solid tags with words. What the caller wants is the strongest text in a list row; open requests sit above a conversation's history; callback number and best time come before name and business. Where a screen file differs from this, follow this.

## Look

- Figtree. Page titles 34px on tabs, 24px on inner pages. Body 16px, secondary 14 to 15px. Android uses sp for text and dp for everything else, and respects larger text settings.
- White ground, `#F4F4F2` panels, `#14161A` ink, `#5C616B` secondary, `#E6E6E2` lines.
- **Color has one job.** Blue `#1F4FE0` (tint `#E9EFFF`): the assistant did it. Black: Matthew did it. Green `#0E7A43`: answer or ready. Red `#B3261E`: missed or end call. Always with a word, never color alone.
- Buttons and tabs are at least 48dp on Android and 44px on the web.
- Three sections: Inbox, Search, Assistant. The "M" circle opens Business line. A live call shows on top of any screen and can be hidden and reopened.

## Screens

| File | Screen | Phase |
|---|---|---|
| Main | Inbox | 2 web, 4 phone |
| Thread | One person: calls, texts and the open request | 2, 4 |
| Transcript | The message first, then what was said | 2, 4 |
| Search | Everything, with the match highlighted | 2, 4 |
| Settings | Business line and costs | 2, 4 |
| Incoming | Ringing | 3 |
| OnCall | You're talking (Hand off is phase 7) | 4 |
| AfterCall | Outcome and note | 4 |
| Devices | Phone check | 4 |
| WhoAnswers | Routing | 4 |
| LiveCall | Assistant is talking (phase 4 shows the timer and Hide only) | 4, then 7 |
| Assistant, Personality, Fix, Test | Teaching it | 5 |
| WebInbox, WebAssistant | The same things on a computer | 2, 4, 5 |

## How things behave

- **A request stays open until Matthew closes it.** Reading a message doesn't finish it, and neither does a later text. If one person has two open requests, ask which one is done.
- **"Call after 3"** is what the caller asked for, not a promise. If the time or number was unclear, say so on the card.
- **Let assistant answer** applies to every device. **Silence** affects only the device in his hand. Android's own Decline button means "not on this phone", and the others keep ringing.
- **Hide never hangs up.** End call looks and sits differently from anything that closes a screen.
- **The lock screen** shows who's calling and nothing about past calls.
- **While a call rings on the web**, a half-written text stays with the person it was for.
- **Drafts are private.** Save draft never reaches callers. Publish applies to new calls only. Going back to an old version makes a new version.
- **Don't show a control that can't work yet.** No disabled buttons for later phases.
- **Say what's true.** "Connecting" until audio is connected. "Sent" isn't "delivered".
