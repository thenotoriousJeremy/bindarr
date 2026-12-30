# What R8 must leave alone in the release build. Capacitor's own plugins bring their rules
# with them. android.yml starts the shrunk app in an emulator and opens the demo.

# A crash report in Play Console with lines that mean something (the mapping goes up with
# the bundle).
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Called by name from native code.
-keep class ai.onnxruntime.** { *; }
-keep class net.zetetic.** { *; }
-keepclasseswithmembernames,includedescriptorclasses class * { native <methods>; }

# Bridge code: methods the web page calls by name.
-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }
-keep class com.bindarr.nativedetector.** { *; }
-keep class com.getcapacitor.community.database.sqlite.** { *; }

# Named by libraries, and not in an app.
-dontwarn org.slf4j.**
