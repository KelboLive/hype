# Third-party notices

Hype is MIT-licensed. These components keep their own licenses.

## Engine

- **piratetok-live-rs 0.5.0** — 0BSD
  https://crates.io/crates/piratetok-live-rs

## Framework

- **Tauri 2** - MIT or Apache-2.0
  https://tauri.app/
- **Rust** crates listed in `src-tauri/Cargo.lock` and `spike-rust/Cargo.lock` - their respective licenses.
- **qrcodegen 1.8** - MIT
  https://github.com/nayuki/QR-Code-generator
- **mp4-muxer 5.2.2** - MIT
  https://github.com/Vanilagy/mp4-muxer

## Fonts

- **Inter** — SIL Open Font License 1.1
  https://github.com/rsms/inter
- **Space Grotesk** — SIL Open Font License 1.1
  https://github.com/floriankarsten/space-grotesk
- **Bricolage Grotesque** — SIL Open Font License 1.1
  https://github.com/google/fonts/tree/main/ofl/bricolagegrotesque

The full OFL texts are in `ui-preview/fonts/OFL.txt` and `ui-preview/fonts/bricolage-OFL.txt`.

## Sounds

The bundled sound effects are from **Kenney** and are **CC0 1.0**.
https://kenney.nl/
https://creativecommons.org/publicdomain/zero/1.0/

See `ui-preview/sounds/LICENSE.txt`.

## Voices

Text-to-speech uses the voices installed in Windows through the local SAPI speech
engine. Hype does not bundle or redistribute voice models. The selected voice is
only used on the machine where Hype is running.

Optional Piper voice packs are downloaded on demand into app data. The Piper
runtime is MIT-licensed (`https://github.com/rhasspy/piper`). Each Piper voice
model has its own upstream model card and licence; see
`https://huggingface.co/rhasspy/piper-voices` before redistributing a voice.

The optional Kokoro HQ pack uses **Kokoro-82M**, Apache-2.0
(`https://huggingface.co/hexgrad/Kokoro-82M`), through the **sherpa-onnx**
runtime, Apache-2.0 (`https://github.com/k2-fsa/sherpa-onnx`). The Kokoro 1.0
English/Chinese model package and runtime are downloaded into app data on
demand; no Kokoro model is bundled with the installer.

## Gift art and catalog

- **Gift catalog metadata** (gift names, IDs and coin values) is derived from
  the public `antiops/tiktok-trending-data` dataset:
  https://github.com/antiops/tiktok-trending-data
  No gift artwork is included.
- **Gift artwork** is loaded at runtime from the image URL sent in the live gift
  event. The icons in `ui-preview/gifts/` are original placeholders used only
  when no live image is available.
- **Viewer profile pictures** are loaded at runtime from the avatar URL in the
  live event. They are not bundled with Hype; the app falls back to the viewer's
  initial when a picture is missing or fails to load.

## Brand

The Hype name and logo are © 2026 KelboLive. The MIT license covers the source
code; it does not grant rights to present a fork as the official Hype app.
