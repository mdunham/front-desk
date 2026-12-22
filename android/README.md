# The Android app

So far: sign-in, the inbox, the line's on/off switch, and one caller's history and transcripts (plan 4.1a and b). It can't ring yet (plan 3.2).

In a thread's workspace:

    ./setup-android.sh
    export ANDROID_HOME="$HOME/android-sdk"
    ./gradlew testDebugUnitTest assembleRelease

The installable file is `app/build/outputs/apk/release/app-release.apk`. Without `ANDROID_KEYSTORE_B64` and `ANDROID_KEYSTORE_PASSWORD` it is signed with a throwaway key, so the next one only installs after uninstalling.

The font is Figtree, under the SIL Open Font License 1.1 (`Figtree-OFL.txt`).
