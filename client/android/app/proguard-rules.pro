# Preserve line numbers and annotations needed by Capacitor reflection and readable crash traces.
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature,InnerClasses,EnclosingMethod

# Capacitor core bridge and plugin annotations.
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.annotation.PluginMethod public *;
    @com.getcapacitor.annotation.PermissionCallback public *;
    @com.getcapacitor.annotation.ActivityCallback public *;
    @android.webkit.JavascriptInterface <methods>;
}

# Installed Capacitor plugins & Capgo OTA updater.
-keep class com.capacitorjs.plugins.** { *; }
-keep class ee.forgr.capacitor_updater.** { *; }
-keep class io.capgo.** { *; }

# PulseChat native app components, services, receivers, and custom plugin.
-keep class com.navodita.pulse.MainActivity { *; }
-keep class com.navodita.pulse.PulseApplication { *; }
-keep class com.navodita.pulse.PulseCallService { *; }
-keep class com.navodita.pulse.PulseFirebaseMessagingService { *; }
-keep class com.navodita.pulse.BootReceiver { *; }
-keep class com.navodita.pulse.PulseNativePlugin { *; }

# Avoid R8 failing on optional Apache/Cordova/Play Services annotations not bundled at runtime.
-dontwarn org.apache.cordova.**
-dontwarn com.google.errorprone.annotations.**
