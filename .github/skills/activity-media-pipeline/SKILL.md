---
name: activity-media-pipeline
description: Produce the media for a KidoCoach activity from a text paragraph. Adds the script to docs/routines_manifest.json, then generates Part 1 (greeting) and Part 2 (narration) audio with Gemini TTS, renders both on the Becky HeyGen Avatar V gesture avatar, runs QA, transcodes, builds captions and archives the sources. Use it to create a new activity from text or to re-render activity videos.
---

# Activity media pipeline (Gemini TTS → HeyGen → captions)

Source of truth: `docs/TTS_HEYGEN_PIPELINE.md`. Read it before starting, and update it when the process changes. The steps below are the executable summary. Publishing is a separate skill (`publish-activity`).

Deliverables per activity `KEY`: `KEY_p1.mp4` (greeting, ~2–4 s), `KEY.mp4` (Part 2, no name), `KEY_captions.json`, plus the archive folder.

MCP tools are deferred. Load them with the tool search before use (`gemini-tts-generate_tts`, `heygen-create_asset_upload`, `heygen-complete_asset_upload`, `heygen-create_video_from_avatar`, `heygen-get_video`, `heygen-create_photo_avatar`, `heygen-get_avatar_creation_status`).

## Languages

English is the original; Spanish (`es`) and Hebrew (`he`) follow it. Each language has its own files and is never merged into or written over another:

| | English | `es` / `he` |
|---|---|---|
| Script | `docs/routines_manifest.json` | `docs/routines_manifest.{lang}.json` (same format) |
| Sample name | Jonathan | Mateo / יונתן |
| Archive | `routines/KEY/option_a/en/` | `routines/KEY/option_a/{lang}/` |
| Published | `avatars/becky/KEY…` | `avatars/becky/{lang}/KEY…` + `locales.{lang}` in `KEY.json` (ADR-028) |

Every step below takes `--lang` (default `en`). For a translation, run Steps 0–6 again with `--lang es` / `--lang he`. A language isn't done until **every** activity has gone through Step 6. Producing only TTS, or one sample activity, is a stopping point to report, not a finished language (see *Status*). Translation rules (child's ear, no gendered address in Hebrew, same tone and length) are in `docs/TTS_HEYGEN_PIPELINE.md` → Languages.

## Step 0: Script the activity in `docs/routines_manifest.json` (always first)

The manifest is the **single source of text** for the activity. TTS, captions and the catalog details JSON all read from it, so the voice, the subtitles and the greeting can't drift apart. Turn the user's paragraph into an entry with the helper (it validates the input and keeps the file's format):

```bash
M=.github/skills/activity-media-pipeline/scripts/manifest.py
python3 $M add --id feed_dog --title "Feed the Dog" --prompt Encouraging \
  --p1 "Doggy time, {name}!" \
  --p2 "Let's fill the bowl with crunchy food. ..."
```

- `--p2` is the user's paragraph, edited only to make it speakable: it's read **verbatim**, so remove stage directions, emoji, bullets and the child's name, and expand symbols ("&" → "and"). Show the user the final text if you changed anything.
- `--p1` is a short greeting (spoken in 2–4 s) containing `{name}`. It's stored with the sample name `Jonathan`. If the user gave none, propose one in the existing style ("Toothbrush time, {name}!").
- `--prompt`: `Encouraging` (default), `Cheerful`, or `Relaxing` (evening/bedtime). These map to the catalog tone `encouraging`/`cheerful`/`calm`.
- Translation → the same command with `--lang es|he`, a translated `--title`, `--p1` and `--p2`. The English script must exist first; the tone is taken from it.
- Alternative script → `--option b` (stored as `opt_b`, archived as `option_b/`). Rewriting an existing option → `--replace`.
- `python3 $M show --id KEY [--lang es]` prints the exact TTS texts and the derived catalog `part1` `{text, tone}`. Use them **verbatim** in every later step.
- Run `npm test`. `tests/activityCatalog.test.cjs` validates the manifest against the catalog seed (`functions/scripts/activity-catalog.seed.json`); the app bundles no activities.

## Step 1: TTS (Gemini)

- Model `gemini-3.8-flash-tts`. Voice **Aoede** (woman/default) or **Kore** (man), the same as `functions/src/index.ts` so dubbed greetings match.
- The text is spoken **verbatim**. Put delivery only in `speechMetadata.style`. Never write "Say cheerfully: …" in the text.
- Part 1 text = `python3 $M text --id KEY --part p1` (e.g. `Doggy time, Jonathan!`). Part 2 text = `python3 $M text --id KEY --part p2`.
- Style from the manifest `prompt`: Encouraging → "encouraging and supportive, speaking warmly to a young child". Cheerful → "energetic, cheerful and motivating". Relaxing → "calm, soft and soothing bedtime tone".
- For ≈40 s+ Part 2 scripts, add to the style: "at a slightly slower, relaxed pace with short pauses between sentences".
- Save the returned WAV as-is (no re-wrapping): `routines/KEY/option_x/{lang}/part1.wav`, `part2.wav`.
- Batch or translated clips: `node .github/skills/activity-media-pipeline/scripts/tts.js --id KEY --lang he --part p2 --out …/he/part2.wav [--slow]` reads the manifest and sends the runtime's exact request (needs `gcloud auth application-default login`). The style stays in English for every language.
- You can't hear the clip, so transcribe it (`faster_whisper`, `language=<lang>`, in the captions venv) and diff it against the script. A misread word → new take; misread twice → reword the line in the manifest. Keep unused takes in `takes/`.

## Step 2: Render (HeyGen Avatar 6 Turbo)

1. Upload each WAV as an asset (create upload → PUT bytes → complete).
2. `create_video_from_avatar` (or `create_video_batch` for many) for Part 1:
   - `avatarId: 6a9c3f4eaab4239be0bab3ee340fa6e5` (Becky gesture avatar)
   - `audioAssetId: <part1 asset>`, `engine: {type: "heygen-avatar-6-turbo"}` (the MCP no longer accepts `avatar_v`)
   - `aspectRatio: "9:16"`, `resolution: "1080p"`, `background: {type: "color", value: "#f6f6fc"}`
   - `motionPrompt` exactly as in `docs/TTS_HEYGEN_PIPELINE.md` → *Current engine* (Part 1: static camera, eyes open, hands down, ends still). Never use a HeyGen script or voice.
3. Wait for completion, download it, then **immediately** copy it to `takes/part1_v{N}_avatar6turbo.mp4`. Extract the last frame:
   `ffmpeg -sseof -0.1 -i part1_render.mp4 -update 1 -frames:v 1 part1_last_frame.png`
4. Render Part 2 the same way with the Part 2 `motionPrompt` (gentle open-hand gestures, hands lower at the end) and `caption: {file_format: "srt"}`. Back it up to `takes/`. Parts may render in parallel.
5. Turbo trims trailing silence: in Step 4, mux the original `part{1,2}.wav` back in, pad with `tpad=stop_mode=clone` and trim to the WAV length.

**Never use:**
- Avatar IV (the default when `engine` is omitted, and also `create_video_from_image`): closed eyes, invented gloves/props.
- Avatar IV Custom Motion: hallucinates watches/bracelets, and rerolls don't fix it.
- Avatar III: almost no motion.
- The old look `976f0236235e4a1fb4f3875f2c297071`: no hand gestures.

Don't animate Part 1's closing frame. It's only the seam reference. For a new gesture avatar, run `create_photo_avatar` via the API on a 720×1280 mid-torso still and wait for `completed` (~10 min). Web-app photo avatars were rejected for avatar_v.

## Step 3: QA (reject and re-render on any failure)

```bash
~/workspace/kidocoach-assets/video/qa_check.sh part1_render.mp4
~/workspace/kidocoach-assets/video/qa_check.sh part2_render.mp4 part1_last_frame.png
```

View the generated sheets (`<render>_qa/full.png`, `hands_N.png`, `first.png`) and check:
- Eyes are open on frame 1. Outfit, hair, framing and background are unchanged. No text.
- Hands are bare and empty in every 0.5 s hands sheet. Accessories often last only 2–3 s.
- Seam SSIM ≥ 0.72 (Turbo) plus a side-by-side check (Part 1 first | Part 1 last | Part 2 first). Part 1 must not end zoomed in, tilted or with half-closed eyes; re-render Part 1 if it does.
- Lips follow the audio (spot-check with sound).

Name rejected takes with the reason: `_gloves`, `_watch`, `_closed_eyes`, `_zoom_tilt`, `_no_gestures`.

## Step 4: Transcode to the published spec

```bash
for p in part1 part2; do
  wd=$(ffprobe -v error -show_entries format=duration -of csv=p=0 $p.wav)
  vd=$(ffprobe -v error -show_entries format=duration -of csv=p=0 ${p}_render.mp4)
  pad=$(python3 -c "print(max(0.0, $wd - $vd + 0.04))")   # Turbo trims trailing silence
  ffmpeg -y -i ${p}_render.mp4 -i $p.wav -map 0:v -map 1:a \
    -vf "tpad=stop_mode=clone:stop_duration=$pad,scale=720:1280:flags=lanczos,fps=25" -c:v libx264 -profile:v high -pix_fmt yuv420p -crf 18 -preset slow \
    -c:a aac -ar 48000 -ac 2 -b:a 160k -t "$wd" -movflags +faststart $p.mp4
done
ffprobe -v error -show_entries format=duration -of csv=p=0 part1.mp4   # cue[0].end
```

## Step 5: Captions

Use the **generate-activity-captions** skill on the transcoded `part1.mp4`/`part2.mp4` (`--lang` for a translation, `--out …/new_captions/{lang}`, `--sample-name` = the language's sample name). Pass `--part1-text` = `catalog_part1.text` from `manifest.py show`, `--script part2.txt` (written with `python3 $M text --id KEY --part p2 > part2.txt`) and `--archive routines/KEY/option_x/{lang}`. Then copy `KEY/KEY_captions.json` to `option_x/captions.json`, and the `.srt`/`.vtt` to `captions_combined.*`.

**Review player (required for every activity and language).** `--archive` writes a self-contained `player.html` into the archive folder. It plays `part1.mp4` → `part2.mp4` as one continuous video with the app-style caption bar and word highlight, and shows the Part 1/Part 2 splice on the waveform. Hebrew renders right-to-left. If the captions were built without `--archive`, run `caption_tool.py archive --review new_captions/{lang}/KEY --dest routines/KEY/option_x/{lang} --sample-name <sample>`. It refuses if the archived mp4s aren't the ones that were captioned. Give the user the path (`open …/player.html`) and get approval before publishing. `new_captions/{lang}/index.html` is the same player for every activity of a language.

If a `script≠voice` diff is a real TTS deviation, re-render the audio. Don't patch the manifest to match a mistake.

## Step 6: Archive + hand off to publishing

Archive to `~/workspace/kidocoach-assets/routines/KEY/option_{a|b}/{lang}/`: `part1.txt`, `part2.txt`, `part1.wav`, `part2.wav`, `part1.mp4`, `part2.mp4` (as uploaded), `part1_last_frame.png`, `part{1,2}.srt/.vtt`, `captions_combined.srt/.vtt`, `captions.json`, `player.html`, and `takes/` (every raw render, never deleted; the published take gets `_PUBLISHED`, a replaced one `_superseded`).

Also keep there what publishing needs: `KEY.json` (en, the details file) or `KEY.locale.json` (es/he: `{"locales": {"<lang>": {label, subtitle, part1: {text}}}}`, with `label` = the translated `title` and `part1.text` = `catalog_part1.text`).

For **publish-activity**, build the details JSON from the manifest: `label` = `title`, `part1` = `catalog_part1` from `manifest.py show`. Get the other fields (emoji, subtitle, timeOfDay, timerSeconds, durationMode, stars, order, tags, routine) from the user.

When filing an existing video, transcribe it and match the text against `docs/routines_manifest.json` and the `part*.srt` files. Never guess from the file name.

## Status (what has been made)

```bash
python3 $M status --remote --write   # → ~/workspace/kidocoach-assets/routines/STATUS.md
```

Lists every activity × language: script, TTS, video, captions, `player.html`, and (with `--remote`) published to Storage. Run it at the end of every session that produces media and report the gaps to the user. Never say a language is done while a row has ❌.

## Checklist

- [ ] Script added to `docs/routines_manifest.json` (`manifest.py add`), and `npm test` passes.
- [ ] TTS texts, caption script and catalog `part1` all come from the manifest, verbatim.
- [ ] Part 1 text = `part1.text` with a sample name. Part 2 has no name.
- [ ] Same TTS model and voice for both parts and the runtime.
- [ ] Avatar 6 Turbo + motionPrompt on the Becky gesture avatar, our audio, eyes open, bare hands, no props, lips in sync.
- [ ] Seam SSIM ≥ 0.72 and checked side by side.
- [ ] Every take is in `takes/`.
- [ ] 720×1280, 25 fps, H.264 High, AAC 48 kHz stereo, faststart.
- [ ] Captions: `cues[0].end` = p1 duration, `{{name}}`, user-approved.
- [ ] `player.html` in the archive folder, watched and approved by the user.
- [ ] Archived under the language's own folder. `manifest.py status --remote --write` was run and the gaps reported. Then run **publish-activity**.
