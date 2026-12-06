# Niyanta Buyer for Android

Open this `buyer` folder in Android Studio. The project uses Android SDK 35, Android Gradle Plugin 8.9.2, Gradle 8.11.1, and JDK 17 or an Android Studio Gradle JDK compatible with Gradle 8.11.1. Select an installed Gradle 8.11.1 distribution in Android Studio if prompted. This checkout has no Gradle wrapper.

## Run locally

1. From the Niyanta project root, start the website with `python app.py --host 0.0.0.0 --port 8000`.
2. For the Android Studio emulator, run the debug configuration. It reaches the host at `http://10.0.2.2:8000`.
3. For a real device on the same Wi-Fi, put `niyantaDebugUrl=http://YOUR_COMPUTER_LAN_IP:8000` in `buyer/gradle.properties` (create it if needed), sync Gradle, and run the debug build. Use the port shown by the Python server if you select another port.

From a terminal with Gradle 8.11.1 installed, a debug build can also be made with `gradle assembleDebug` from this folder. The optional flag `-PniyantaDebugUrl=http://YOUR_COMPUTER_LAN_IP:8000` sets the debug server.

## Release

Set `niyantaReleaseUrl=https://YOUR_NIYANTA_HOST` as a Gradle property before building and signing. The release app requires HTTPS and displays a setup message when no host is configured. The shop must run the Niyanta backend that includes buyer-app sign-in restrictions.

The app uses the existing mobile website in a WebView with its own cookies. Matching buyer credentials work here. The backend rejects credentials for other roles and ignores non-buyer sessions in this app. The normal website continues to support all roles. The app marker identifies the login context. Access to role-specific API endpoints still depends on the authenticated account role.
