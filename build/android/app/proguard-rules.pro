# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.

# Keep native methods
-keepclasseswithmembernames class * {
    native <methods>;
}

# Keep Wails bridge classes
-keep class com.wails.app.WailsBridge { *; }
-keep class com.wails.app.WailsJSBridge { *; }

# Keep InfoBox NFC / BLE / link bridges and their @JavascriptInterface methods.
-keep class app.infobox.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# HCE service is resolved by the system from the manifest.
-keep class app.infobox.nfc.NfcPresenterService { *; }
