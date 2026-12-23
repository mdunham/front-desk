# Setting up the assistant

How to change what callers hear, with worked examples you can copy. Everything here works on the website and in the Android app unless it says otherwise.

**Jump to an example:** [1. Greeting and hours](#example-1-change-the-greeting-and-add-your-hours) · [2. Let the assistant answer while you're at work](#example-2-let-the-assistant-answer-while-youre-at-work) · [3. Family always rings you](#example-3-family-always-rings-you) · [4. A group of suppliers](#example-4-a-group-of-suppliers) · [5. New callers at night are urgent](#example-5-new-callers-at-night-are-urgent) · [6. Press 5 to accept a call](#example-6-press-5-to-accept-a-call-from-one-number) · [7. A question for one kind of job](#example-7-a-question-for-one-kind-of-job) · [8. Fix a wrong answer](#example-8-fix-a-wrong-answer)

The phone numbers in the examples are made up. Use your own.

## The basics

**Where it is.** Two screens do everything:

- **Assistant**: what it says, what it knows, and how certain callers are treated.
- **Business line**: whether the line is on, who answers, spending limits and blocked callers. Open it with the round **M** button at the top, on the website and in the app.

**Nothing changes for callers until you press Publish.** The steps are always the same:

1. Change something on the Assistant screen.
2. Press **Save draft**. Only you can see it.
3. Try it: **Try a number** for rules, or the **Test** tab for what it says (**Test it** in the app).
4. Press **Publish**. The next call uses it. A call already going keeps the old setup to the end.

If you don't like it, open **Earlier versions** at the bottom and press **Use again**.

Two things skip the draft and apply right away: a topic's name and how to recognize it, and everything on the Business line screen.

## What you can set

The Assistant screen has four tabs. The first, **How it answers**, is for every caller.

| Setting | What it does |
|---|---|
| Voice | Five voices. **Hear** plays each one |
| Opening words, Closing words | The start and end of the greeting. Between them it always says "I'm Matthew's automated assistant, and I keep a transcript for him." |
| How much it says | Brief, Normal or Chatty |
| How it sounds | Casual, Friendly or Formal |
| When a caller pauses | How long it waits before answering. **Waits** is about a second, **Jumps in** is quick but may cut people off |
| In your own words | How to come across, such as "be upbeat, and use the caller's first name" |
| What it knows | Facts. It only answers from these |
| What it asks | Questions it asks before taking a message. The answers show on the message |
| Your instructions | Anything else, such as "offer Thursday visits first" |

**Treat all of it as public.** A caller can be told anything you write here. Don't put in a door code, your cell number or another customer's details.

**What you can't turn off.** It always says it's automated. Asking for Matthew or pressing 0 always tries your cell, unless the caller is blocked or the line is off. It never asks for a card number. It tells people in danger to call 911. It never agrees to charges by itself.

## Caller rules

A rule changes things for some callers. Each has three parts:

| Part | Choices |
|---|---|
| **Who** | These numbers, A group, First-time callers, People who've called before, or Callers who hide their number |
| **When** | Always, or certain days and hours, in Central time. Hours can cross midnight |
| **What changes** | Who answers, urgent, a topic, the longest call, the voice, the greeting, the facts, the questions and more |

Four things to know:

- **The first rule that matches is the only one used.** Put the narrow ones, such as one person, above the broad ones, such as first-time callers. Move them with **Move up** and **Move down**.
- **A rule replaces, it doesn't add.** If a rule has its own facts, the assistant knows only those facts for that caller. The same goes for questions and instructions.
- **There is no "everyone" choice.** For everyone, change the How it answers tab, or make one rule for first-time callers and one for people who've called before.
- **Caller ID can be faked.** A rule should change manners, not share secrets.

**Quick ways to make one.** Type what you want under **Describe a rule** and press **Fill in the form**, then check what it filled in. On the website you can also open someone's conversation and press **Make a rule for this caller**. Both put the new rule first. **Add a rule** puts it last.

---

## Example 1: change the greeting and add your hours

*You want callers to hear a shorter hello, and to get an answer when they ask about hours.*

1. Open **Assistant**. You start on **How it answers**.
2. In **Opening words**, type `Thanks for calling Consult Matt.`
3. In **Closing words**, type `What can I do for you?`
4. Under **What it knows**, press **Add a fact**. Name it `Hours` and type `Matthew takes calls weekdays from 3 PM to 7 PM, and Saturday mornings.`
5. Press **Save draft**.
6. Open the **Test** tab. Type `When are you open?` and press **Test**. It answers three times, for three ways of asking.
7. Press **Publish**.

**Callers hear:** "Thanks for calling Consult Matt. I'm Matthew's automated assistant, and I keep a transcript for him. What can I do for you?"

## Example 2: let the assistant answer while you're at work

*Your phone should stay quiet from 6 AM to 2 PM on weekdays, except for one important customer.*

This one is on the **Business line** screen, not the Assistant screen. It applies right away.

1. Open **Business line**, then **Who answers**.
2. Leave **Ring me first** picked, for the rest of the day.
3. Set the days and times to Monday to Friday, 06:00 to 14:00. On the website, press **Save hours**.
4. Turn on **When I'm at work**.
5. Under **Always ring for favorites**, add `620-555-0141`.

**What happens:** at 10 AM on Tuesday, a stranger gets the assistant right away and your phone stays quiet. The favorite rings your cell first. At 4 PM, everyone rings your cell first.

**Which setting wins:** a caller rule that says who answers, then favorites, then work hours, then the usual choice.

## Example 3: family always rings you

*When Mom calls, your phone rings even at work. If you miss it, the assistant is friendly and doesn't ask business questions.*

1. Open **Assistant**, then **Caller rules**, then **Add a rule**.
2. **Name**: `Mom`
3. **Who**: `These numbers`. **Numbers**: `620-555-0142`
4. **When**: `Always`
5. **Who answers**: `Ring me first`
6. **Opening words**: `Hi! Matthew can't get to his phone.`
7. **Closing words**: `Want me to tell him you called?`
8. **How it sounds**: `Casual`
9. Tick **Ask different questions** and leave the box empty. Now it asks none.
10. Press **Move up** until Mom is first.
11. Under **Try a number**, type her number and press **Try**. It should say it uses the rule "Mom".
12. **Save draft**, then **Publish**.

A favorite (example 2) would also ring your phone. Use a rule when you want the assistant to act differently too.

## Example 4: a group of suppliers

*Three suppliers call about deliveries. They shouldn't hear the sales questions, and you want one answer from them.*

1. In **Caller rules**, under **Groups**, press **Add a group**. Name it `Suppliers` and put one number on each line.
2. Press **Add a rule**. **Name**: `Suppliers`. **Who**: `A group`. **Group**: `Suppliers`.
3. **Who answers**: `Assistant answers first`
4. **Longest assistant call**: `2 minutes`
5. Tick **Ask different questions** and type `What is the order number, and when will it arrive?`
6. **Save draft**, try one of the numbers, then **Publish**.

When a supplier changes a number, change the group. Every rule that uses it follows.

## Example 5: new callers at night are urgent

*Someone who has never called before and rings at 9 PM probably needs help now.*

The quick way: under **Describe a rule**, type `When a new caller calls between 6 PM and 6 AM, let the assistant answer and mark the message urgent.` Press **Fill in the form** and check it against these steps.

1. **Name**: `New at night`
2. **Who**: `First-time callers`
3. **When**: `Only certain days or hours`. Leave every day ticked. **From** `18:00`, **To** `06:00`.
4. **Who answers**: `Assistant answers first`
5. Tick **Mark the message urgent**.
6. Under **Try a number**, enter a number that has never called, pick a day and `21:00`, and press **Try**.
7. **Save draft**, then **Publish**.

The email's subject starts with "URGENT", and the message shows it in the inbox. If you pick only some days, a night belongs to the day it starts on. So Friday night covers 2 AM on Saturday.

## Example 6: press 5 to accept a call from one number

*A calling service rings you from one number. A recording says "You have a call from... To accept, press 5." You want Front Desk to press 5 for you.*

**Not proven on a real phone yet.** This is built, and it passes tests with pretend calls. No real service has called it. See "What could go wrong" below before you count on it.

### Before you start

- **Know the exact number** the service calls from. It has to be a number, not a group or a kind of caller.
- **Know what the recording says.** You need a few words from it that come before or with the instruction. For "To accept, press 5", use `to accept`.
- **Know what accepting costs.** Some services bill the person called. Front Desk can't see or limit that bill. Use a prepaid account with automatic refill off.

### Set it up

1. Open **Assistant**, then **Caller rules**, then **Add a rule**.
2. **Name**: `Accept with 5`
3. **Who**: `These numbers`. **Numbers**: `620-555-0150`
4. **When**: `Always`
5. Tick **Press a key to accept their collect call**. More boxes appear, and "Who answers" can't be changed any more, because the assistant has to hear the recording first.
6. **Key to press**: change `1` to `5`
7. **Words the recording says**: `to accept`
8. **Most to accept in a day**: `1`. **Most in a month**: `5`. Raise these if you expect more.
9. **Opening words**: `Hi, you've reached Matthew's phone.` **Closing words**: `Say his name and I'll try to get him.`
10. Press **Move up** until this rule is first.
11. Under **Try a number**, type `620-555-0150` and press **Try**. It should say it uses "Accept with 5".
12. **Save draft**, then **Publish**.

![The finished rule on the website](images/press-5.png)

### What happens when they call

| Time | What happens |
|---|---|
| The call arrives | The assistant answers. Your cell doesn't ring. It stays silent and listens |
| The recording says "To accept" | The server checks today's and this month's count, then presses 5, once |
| The tone finishes | The assistant greets the person with your words |
| They say "Matthew" | Your cell rings. Press 1 to talk |

You can also watch the words on the website or in the app and tap **Take over the call**.

**If something is different:**

- The line is quiet for 4 seconds: it treats them as a normal caller, says hello and presses nothing.
- The words never come within 45 seconds: the same.
- The limit is used up: they get voicemail, and pressing 0 tries your cell. The inbox says why.
- The recording says "press five" while you typed "press 5": those count as the same.

### Choosing the words

The server compares your words with what Gemini writes down. Pick 2 to 4 plain words that are said the same way every time. Leave out names, and leave out anything the recording says before it's ready for a key. Capital letters and punctuation don't matter.

| The recording | Good | Poor |
|---|---|---|
| "To accept this call, press 5." | `to accept this call` | `call` (could be said earlier) |
| "Press 5 to connect." | `press 5 to connect` | `connect` |

It presses one key, one time. It can't enter a PIN or go through two menus.

### Trying it without a real call

Test by typing and Talk to the draft both skip the key press, and say so. To see it work, use the pretend phone on a laptop:

1. Run `cd worker && npm run call`, and open the address it prints. [Its notes](../../worker/pretend-twilio/README.md) cover the first run.
2. Open `http://127.0.0.1:8021` in a second tab. This is a separate copy of Front Desk, only on the laptop. Sign in. The emailed code shows up on the pretend phone's page.
3. Set up and publish the same rule there.
4. On the pretend phone, call from `+16205550150` and read the recording aloud: "You have a call. To accept, press five."

The log shows the key when it's pressed. The voice is the real Gemini, so this also shows whether it writes the words down correctly.

### What could go wrong on a real call

1. **The call may never arrive.** Some calling services refuse internet phone numbers, and Twilio's are that kind. Ask the service first.
2. **The words may be written down late or wrong.** Then no key is pressed. Try different words.
3. **The service may not accept the tone.** Some listen only for certain kinds.
4. **Bringing you in may end the call.** Some services hang up if they detect a third person, and ringing your cell can look like that.

After the first real try, open the call's transcript. It shows what was heard, which tells you which of these it was.

## Example 7: a question for one kind of job

*You sell phone assistants and websites. You want calls sorted, and one extra question about websites.*

1. Open **Assistant**, then **Topics**, then **Add a topic**.
2. Name it `Websites`. **How to recognize it**: `asks about a new website or changes to one`. Press **Add topic**. This part applies right away.
3. Under **Questions for this topic**, add `Do you have a website now, and what is its address?`
4. Under **Facts for this topic**, add what you charge for one.
5. **Save draft**, then **Publish**.

The assistant asks the question only when the call is about websites. The call is tagged, and on the website you can pick the topic in the inbox to see only those. If it picks the wrong one, change the tag on the call there. Your choice stays.

You can have 20 topics in use. Retiring one keeps it on old calls.

## Example 8: fix a wrong answer

*A transcript shows the assistant quoting an old price.*

1. Open the call, then **Transcript**.
2. Press **Fix this** beside the wrong answer.
3. Type the right one, such as `Setup is 400 dollars now`, and press **Find the fact**.
4. It picks one fact to change and shows the old words and the new ones. If it picked the wrong fact, choose another. If another fact disagrees with your new one, it says so.
5. Press **Save to draft**. Callers hear the old answer until you publish.
6. Open the draft and press **Publish**.

---

## Testing before you publish

| Test | What it shows | What it doesn't |
|---|---|---|
| **Try a number** | Which rule would be used, and why every other one wasn't | What the assistant says |
| **Test by typing** | Three typed answers from your draft | The voice. It uses a text model, so a call may word it differently |
| **Talk to the draft** | The real voice and the real setup, through your microphone | Ringing your cell, or pressing a key |

Pick a number and time in the tests to see how a rule changes the answer. Describe a rule, Fix this and Test by typing share 20 uses a day. Talking has 5 a day, 3 minutes each.

## When it doesn't do what you expected

| What you see | Look here |
|---|---|
| Callers still hear the old words | Was it published? The bar at the bottom says "This is what callers hear now" when it was |
| The wrong rule was used | The call shows which rule it used. A rule higher up probably matched first. **Try a number** says which |
| The assistant forgot your usual facts for one person | That person's rule has its own facts, which replace the usual ones |
| "The draft changed somewhere else" | You saved from another device. Reload to see it, then make your change again |
| No rule matches someone who has called before | The number may be hidden. A hidden number matches only "Callers who hide their number" |
| The assistant doesn't answer at all | See the Business line screen: the line may be off, or a limit reached |

## The limits

| Thing | Most |
|---|---|
| Rules | 50 |
| Groups | 20, with 100 numbers each |
| Facts | 60, and about 12,000 characters in all |
| Questions | 10 |
| Opening or closing words | 300 characters each |
| Your instructions | 2,000 characters |
| Topics in use | 20 |
| Collect calls accepted | 1 to 5 a day and 1 to 31 a month |
