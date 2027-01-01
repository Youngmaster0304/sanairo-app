# Project-specific R8 / ProGuard rules for Sanairo (Capacitor WebView app).
#
# Release builds run R8 in full mode with resource shrinking
# (android/app/build.gradle: minifyEnabled true, shrinkResources true).
# Capacitor core and Capacitor plugins ship consumer rules that keep
# @CapacitorPlugin classes and @PluginMethod / @PermissionCallback methods;
# the rules below keep app entry points, WebView JS bridges and the
# Firebase Messaging service that push notifications rely on.

# Keep the application entry point and anything the manifest references.
-keep class com.sanairo.app.** { *; }

# Capacitor bridge and plugin runtime (defensive: also covered by Capacitor's
# consumer rules, kept here so a plugin upgrade cannot silently break it).
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * { *; }
-keep public class * extends com.getcapacitor.Plugin { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}

# Methods exposed to JavaScript through @JavascriptInterface.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Cordova plugin bridge (Capacitor compatibility layer).
-keep public class * extends org.apache.cordova.* { *; }

# Firebase Cloud Messaging (push notifications). The service is registered by
# the library manifest; keep its entry points and the token classes.
-keep class com.google.firebase.messaging.** { *; }
-keep class com.google.firebase.iid.** { *; }
-dontwarn com.google.firebase.**

# Keep generic signatures, annotations and line numbers so crash reports stay
# readable and reflection-based libraries keep working.
-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod, LineNumberTable, SourceFile

# Obfuscate the source file name only (keeps line numbers for stack traces).
-renamesourcefileattribute SourceFile
