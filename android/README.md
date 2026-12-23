# The Android app

So far: sign-in, the inbox, the line's on/off switch, and one caller's history and transcripts, search, message alerts (plan 4.1a to c), and the Assistant screen: voice, greeting, personality, facts, questions, drafts, publishing and earlier versions (5.13a), plus caller rules, groups, Describe a rule and Try a number (5.13b), plus topics, "Test by typing" and "Fix this" on a transcript (5.13c), and "Talk to the draft" (5.13d), and live words while the assistant is on a call (7.1), and notes on calls with "After your call" (4.2), and texts you sent with the box to send one (6.2, off until texting is approved), and website calls while the app is open (8.5). Alerts check about every 15 minutes; instant ones and ringing need push messages (plan 3.2).

In a thread's workspace:

    ./setup-android.sh
    export ANDROID_HOME="$HOME/android-sdk"
    ./gradlew testDebugUnitTest assembleRelease

The installable file is `app/build/outputs/apk/release/app-release.apk`. Without `ANDROID_KEYSTORE_B64` and `ANDROID_KEYSTORE_PASSWORD` it is signed with a throwaway key, so the next one only installs after uninstalling.

The font is Figtree, under the SIL Open Font License 1.1 (`Figtree-OFL.txt`).
