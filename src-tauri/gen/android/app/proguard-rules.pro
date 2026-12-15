# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
-keepclassmembers class dev.hermes.bot.SystemBarsBridge {
    @android.webkit.JavascriptInterface <methods>;
}

# Rust calls MainActivity.startKeepAlive / stopKeepAlive through the activity
# object. Those methods name KeepAliveService. R8 must not rename or drop them:
# a missing method leaves a pending JNI exception, and detaching the connection
# thread then kills the process.
-keep class dev.hermes.bot.KeepAliveService { *; }
-keep class dev.hermes.bot.KeepAliveService$Companion { *; }
-keepclassmembers class dev.hermes.bot.MainActivity {
    public void startKeepAlive();
    public void stopKeepAlive();
}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile