# AP 图标去白边

使用内置 ImageGen 编辑图标，选择的高分辨率输出为 [ap-borderless.png](assets/ap-borderless.png)。运行时通过不同尺寸的 PNG、ICO 和嵌入 PNG 的 SVG 使用同一图案。

Android 图标覆盖资源在 `native-app/android/res`，重新生成 Android 工程后复制到 `src-tauri/gen/android/app/src/main/res`。API 26 及以上使用米白底的自适应图标。

## 生成提示词

```text
Use case: background-extraction. This image is the exact approved AP app icon, an ivory rounded-square tile with layered green mountain/page shapes. Remove only the external white canvas and the cast shadow OUTSIDE the ivory rounded-square tile, making that entire outer region genuinely transparent. Preserve the ivory rounded tile, its corner shape, all green mountain contours, the tiny golden edge highlight, the paper texture, and their proportions exactly. Do not redesign, recolor, add outlines or text, or change the internal composition. Fit the retained icon tile tightly to the square output bounds with only the transparent corners implied by its rounded shape. The icon must fill the output with no white margin or white halo. Output real RGBA transparency, not a checkerboard drawing.
```

## 边缘清理提示词

```text
Refine only the alpha edge of this AP icon. Preserve all of the ivory tile and green mountain artwork exactly as pictured. The outer perimeter must be one perfectly smooth rounded square, fitted edge-to-edge with clean anti-aliased corners. Delete every stray white fleck and irregular white halo outside that rounded-square perimeter, and make all space outside it transparent. No outer shadow, white canvas, jagged border, additional padding or added outline. Do not change the artwork, texture, colors, highlight, proportions, or interior.
```
