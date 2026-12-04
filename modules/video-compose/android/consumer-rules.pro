# Media3 Transformer failed to start only in minified (R8) Play builds on a Mi 9 (Android 10),
# while debug builds on the same phone worked. Keep Media3 as shipped so release behaves like debug.
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**
