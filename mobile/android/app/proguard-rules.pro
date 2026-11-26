# The text-recognition plugin can use extra ML Kit scripts (Chinese, Devanagari, Japanese,
# Korean). The app only uses Latin, so those packs aren't bundled: don't fail on them.
-dontwarn com.google.mlkit.vision.text.chinese.**
-dontwarn com.google.mlkit.vision.text.devanagari.**
-dontwarn com.google.mlkit.vision.text.japanese.**
-dontwarn com.google.mlkit.vision.text.korean.**
