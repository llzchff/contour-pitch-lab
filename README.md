# Contour · Vocal Pitch Lab

A local-first vocal pitch detector and annotator. Drop a vocal take and you get
a continuous F0 contour, quantized semitone notes and an interactive piano roll
with pitch-preserving varispeed, A–B loops and a playable reference keyboard.
On top of that you get range diagnostics, a draggable vocal ceiling, a key
transposition simulator, note-correction tools with undo, and detection
settings that re-run live. Your work exports as an annotated PNG, a Standard
MIDI File or a project file that you can reopen. All of it is computed in your
browser tab.

## Open it

**Double-click `Contour.html`.** It's the whole app in one self-contained file:
code, the analysis worker, styles, fonts and icon are all inside it. It needs
no install, no server and no internet, and it runs in Chrome, Edge, Firefox
and Safari. Double-clicking `index.html` forwards to it too. (`index.html` is
the developer entry point, which only runs through `npm run dev`.)

Browsers refuse to load separate script, worker and font files for a page
opened from disk (`file://`), which is why the build inlines everything:

- the worker is a classic script in a Blob URL, because module workers from Blob URLs are blocked on `file://`;
- fonts are data URIs.

## Live pitch while you sing

Press **V** (or the microphone button in the top bar, or **Sing live** on the
start screen) and sing.

- **The pitch line:** a horizontal line spans the screen and moves up and down with your voice. Your exact pitch rides on the line as note, cents and Hz (for example `A4 +12¢ 445.1 Hz`).
- **Target guide:** a thin guide marks the nearest semitone, and the gap between the guide and the line is green within ±10¢, amber within ±25¢ and red beyond.
- **Big readout:** the card at the top-left shows the same values large enough to read from a distance, with a −50…+50¢ meter.
- **Note axes:** a piano keyboard on the left (the sung key lights up, and a click plays a reference tone) and note names on the right let you read the line against either side.
- **Trail:** the last 5, 10 or 20 seconds scroll behind the line, so you see your vibrato, scoops and drift.
- **Vocal ceiling:** shown here too. The line, label and trail turn crimson above it, and a badge says so.

The **Response** setting controls how much the line follows quick wobbles:
Fast shows every wobble, Steady calms vibrato, and the trail always keeps the
full detail. **Follow** keeps the line in view; drag or wheel to move or zoom
the range, and **Centre** (F) recentres on your voice. The session stats show
your sung range (notes held at least 150 ms), the share of time within ±15¢ of
a semitone, and the time spent singing.

The inspector has the microphone device, a sensitivity gate (Low for a noisy
room, High for soft singing) and the A4 tuning reference.

How it works:

- The mic signal goes through a high-pass and a low-pass filter into an `AnalyserNode`, and every animation frame runs the same YIN detector (with its octave guard) on the newest ~40 ms.
- Frames under the level gate count as silence.
- A frame that jumps more than 0.7 st away from the median of the last five is treated as an octave blip and replaced by that median, so blips never reach the screen while vibrato keeps its full swing.
- The shown note changes only 62¢ past the current one (hysteresis), so glides and borderline pitches don't flicker.
- Echo cancellation, noise suppression and auto-gain are turned off, because they bend pitch.
- Nothing is recorded or sent. The mic runs only while the live view is open, and it is released when you leave.

`src/live/micPitch.ts` holds the engine, `src/live/liveRenderer.ts` the
display, and `src/services/liveMic.ts` the mic lifecycle.

### The same pitch line in the piano roll

The piano roll gets the same line during playback, or wherever you park the
playhead.

- **The line:** it spans the roll at the sung pitch under the playhead and follows the contour frame by frame. It is strongest around the playhead and fades toward the edges, so it doesn't cross out other notes' labels.
- **The label:** the exact values ride beside the playhead (for example `C5 +4¢ 524.4 Hz`), and the label tags the view when it's transposed.
- **The guide:** a short line just behind the playhead marks the nearest semitone, coloured by how far off the pitch is, and the sung key lights up on the keyboard.
- **Breaths and edges:** through short breaths the line holds, dashed, for a moment instead of flickering. Above the vocal ceiling it turns crimson. When the pitch is outside the visible range, the label pins to the edge with an ↑ or ↓.

Toggle it with **P** or the **Pitch line** chip in the toolbar. The line,
guide and label are DOM overlays moved by transforms, like the playhead, so
follow playback still runs at 60 fps with no canvas repaints.

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 74 tests: DSP, pipeline, resampling, sniffing, viewport, loop math, key, editing, MIDI, projects, live pitch (vitest)
npm run build      # type-check + build the single-file app: dist/index.html and ./Contour.html
```

No file handy? Click **Load demo vocal phrase** (on the drop screen, or the
sparkle button in the top bar). It synthesizes a 12-second sung melody with the Web
Audio API and runs it through the normal pipeline. Press **?** for every
shortcut.

## Privacy model

- Audio is read with `File.arrayBuffer()` and decoded with `AudioContext.decodeAudioData`. Nothing is uploaded.
- There are no runtime network calls. The fonts (Inter, JetBrains Mono) are bundled from npm, not fetched from a CDN.
- There are no ML models. The detector is about 750 lines of plain TypeScript.
- Exports (PNG, MIDI, project, data) are built in the tab and saved through temporary `Blob` URLs, which are revoked right after the download starts.

## Pipeline

```
File ─► decodeAudioData (main, native) ─► chunked channel copy (yields every ~1 ms)
     ─► [worker] downmix ─► anti-aliased resample to 22.05 kHz ─► peak pyramid
     ─► [worker] zero-phase biquad bandpass (80–1100 Hz)
              ─► FFT-YIN per frame (+ octave guard) ─► relative silence gate
              ─► voiced-run median filter ─► edge-jump trim ─► note segmentation
     ─► store ─► UI
```

The heavy loops run in `src/workers/pitch.worker.ts`. In a headless-Chrome
profile of a 2:49 stereo 48 kHz file, the main thread logged no long tasks
during the ≈2 s analysis. Cancelling terminates the worker outright, because a
synchronous DSP loop can't be interrupted by a message.

## Piano roll (Phase 2)

| Do this | To get this |
| --- | --- |
| Wheel | Zoom time around the cursor (eased) |
| Ctrl/Alt + wheel | Zoom pitch around the cursor |
| Shift + wheel, trackpad sideways | Scroll time |
| Space + drag, middle-drag | Pan (tapping Space still plays/pauses) |
| Click | Seek |
| Alt + click a note | Hear its pitch |
| Drag on the ruler | New A–B loop (snaps to note edges; hold Alt to disable snapping) |
| Drag loop edges or body | Resize or move the loop; double-click it to clear |
| Press or drag on the keyboard | ADSR reference tone, with glissando while dragging |
| Minimap | Click to seek, drag the box to pan, drag its edges to zoom, double-click to show all |
| Keys | `L` loop · `[` `]` loop in/out at playhead · `F` auto-fit range · `+`/`−` zoom · `Home` start |

**Rendering.** Layer 1 (grid and note blocks) and layer 2 (contour and labels)
are HiDPI canvases. Both are drawn one view-width wider than the viewport, and
follow-scroll and horizontal panning move them with a compositor
`translate3d`. The canvases only repaint when the view runs off that
pre-drawn area, and a zoom animation repaints just the visible slice. The
view origin is snapped to whole device pixels, so scrolling stays crisp.
Playhead, loop band and hover marks are DOM elements moved with transforms,
so plain playback doesn't repaint any canvas. In headless Chrome on a 2-vCPU
VM with software rasterisation, follow-scroll holds 60 fps at 2× pixel
density on a 2:49 file. Note labels sit on the contour layer on a pill, so
the pitch line never crosses the text. Labels of notes that started
off-screen stay pinned to the left edge.

**Playback.** `audio/playback/engine.ts` has two backends:
- **1×**: `AudioBufferSourceNode`. A–B loops use the node's native
  `loopStart`/`loopEnd`, so they are sample-accurate and gapless. The clock
  comes from `AudioContext.getOutputTimestamp()`, which is latency-compensated
  and interpolated between render quanta.
- **0.5× / 0.75× / 1.25×**: an `HTMLAudioElement` with `preservesPitch`,
  routed through a `MediaElementAudioSourceNode`. The playhead is
  extrapolated from the media clock, and the loop seeks back on a precise
  timer. If the browser can't play the file this way, it falls back to buffer
  playback, the pitch then shifts with speed, and the speed control's tooltip
  says so.

In the headless test, measured from the output signal, the sung G4 stayed
within ±11¢ at every speed, and the playhead advanced at 0.50×, 0.75× and
1.25× of real time.

**Solfège.** Movable-do labels use a key estimated with
Krumhansl–Kessler profiles over note durations. Minor keys use la-based
minor. You can override the key with the “Do =” picker.

## Diagnostics, transposition and editing (Phase 3)

### Range diagnostics and the vocal ceiling

The Inspector's **Range diagnostics** shows the lowest and highest note, the
median pitch (weighted by duration, with cents), the tessitura (the middle 80%
of sung time, p10–p90), the span and the total sung time. Notes shorter than
**80 ms** (`MICRO_NOTE_MS`) count as micro-glitches and are left out of all of
these figures, so a stray blip can't set your "highest note".

The **vocal ceiling** is a dashed crimson line across the roll. It starts at
**G#4**. You can drag the line or its label, use the −/+ stepper, or pick a voice
preset. Notes above it turn crimson, the band above it gets a faint red tint, and
the minimap marks them too. The Inspector counts **notes above ceiling** with
their total time and peak note, and the top bar shows the same count as a ▲
badge. This counter includes micro-notes, because a cracked note above your
ceiling still matters. The Inspector also shows **headroom** (how far the
highest valid note sits from the ceiling) and **Highest key that fits**, whose
button applies the transposition that brings the phrase under the ceiling.

### Transposition simulator

**Transpose** in the top bar goes from −6 to +6 semitones (double-click resets
it). It shifts the display model: note labels, solfège and MIDI numbers, the
estimated key, the contour, the diagnostics, the ceiling warnings, the
summary and the JSON export. It is an analysis tool and doesn't pitch-shift
the audio. The keyboard and Alt+click audition play the displayed (transposed)
pitches.

### Note correction

| Do this | To get this |
| --- | --- |
| Click a note | Select it (Shift/Ctrl/⌘ + click toggles) |
| Drag on empty space | Marquee select (modifiers add to the selection) |
| Click empty space | Clear the selection and seek |
| Double-click a note | Seek to its start |
| `Ctrl/⌘ + A` | Select all notes |
| `Shift + ↑/↓`, `PageUp/PageDown`, **±12** | Octave up/down: the block *and* its contour move 12 st (fixes octave errors) |
| `↑/↓`, **±1** | Semitone nudge: re-labels the target note, keeps the measured contour, and recomputes the cents offset against the new target |
| `Delete` / `Backspace` | Delete the notes and hide their contour frames |
| `M`, **Merge** | Merge runs of adjacent selected notes into one block, re-measured from the corrected contour |
| `Ctrl/⌘ + Z` · `Ctrl/⌘ + Shift + Z` (or `Ctrl + Y`) | Undo · redo (up to 150 steps, labelled in the toolbar tooltips) |
| `Esc` | Clear the selection |

A floating selection bar shows the count and the same actions.

**Edit model.** The analysis result is never mutated. Each history step is an
immutable `Doc` = `{ result, notes, hidden, label }`. Edited notes carry
`shifts` (per-frame-range semitone offsets), and `hidden` lists deleted frame
ranges. `correctedMidi(doc)` derives the corrected contour (memoised per doc),
and `buildDisplayModel(doc, transpose)` applies the transposition on top.
Because snapshots share all unchanged arrays, undo is just a pointer swap.

### Live re-analysis

The Inspector's detection controls apply as you drag them. Changes are
debounced by 300 ms, and the worker re-runs on the cached 22.05 kHz PCM while
the roll, view, selection and playback stay put. The controls are the bandpass
band (log-scale dual slider plus number fields), confidence threshold,
smoothing, minimum note duration, hop size, and (under Advanced) the silence
gate and gap bridge. **Min note duration** and **gap bridge** only
re-segment the existing contour, so they take a fast path (a few ms).
Changes made while a run is in flight are queued and applied when it finishes.

Each re-analysis is one undo step, so `Ctrl/⌘ + Z` brings back the previous
analysis, its parameters *and* any note edits made on it. Because new detection
replaces your edits, the Inspector warns when edits exist. A full
re-analysis of a 2:49 file took about 3.3 s in the test VM while the UI kept
playing and follow-scrolling at about 50 fps, with no main-thread long tasks.

## Export, projects and power-user tools (Phase 4)

### Export (Ctrl/⌘+E)

| Format | What you get |
| --- | --- |
| **Annotated image** (`.png`) | The piano roll drawn into an offscreen canvas at 1–3× density: a song-range header (title, key, transposition, stat tiles, and a mini keyboard with the sung range, tessitura and ceiling), the time ruler, the piano keys, labelled note blocks, the pitch contour, the dashed ceiling line, and a legend. Range: whole take, visible area or loop. The width is 1280–3840 px before density. Canvases are capped at 48 MP and 16 384 px per side, so density is reduced automatically for very large exports and the dialog says so. The dialog shows a live preview drawn by the same painter. |
| **MIDI file** (`.mid`) | A zero-dependency Standard MIDI File writer, format 0, 480 PPQ. It writes the track name, a tempo meta event, 4/4 time, a key signature from the estimated key, an optional GM program, and note-on/off at the notes' exact times (the tempo only sets the DAW's bar grid). Options: shown (transposed) or sung pitches, velocity from each note's loudness or fixed, skip notes under 80 ms, and **pitch bend from the contour**, which writes the sung vibrato, scoops and drift as bends within a ±2 st range (sent as RPN 0). Repeated same-key notes never overlap; ties put note-off before note-on. |
| **Project** (`.contour.json`, also **Ctrl/⌘+S**) | The work you can't recompute: detection settings, the edited notes with their octave corrections and deleted ranges, ceiling, transposition, label style, contour visibility and loop. Audio and contour are not stored, so files are a few KB. |
| **Analysis data** (`.pitch.json`) | The full numeric export from Phase 3: diagnostics, edited notes and every voiced frame. It is for scripts and can't be opened again as a project. |

### Opening a project

Open a project with **Ctrl/⌘+O** or **O**, or drop it on the window.

- **The same take is loaded:** the project's settings re-run the analysis, then the notes are laid back on top. This is a single undo step, so Ctrl/⌘+Z shows the raw analysis underneath.
- **No take is loaded:** the project waits ("Project ready"). When you open its audio, that take is analysed with the project's settings straight away.
- **A different take is loaded:** you're asked first.

Takes are recognised by a fingerprint of the file (a hash of its first and last 256 KB plus its size), with a fallback of same name, size and duration. Every field is validated and clamped on open, and damaged files give a readable error and change nothing.

If you have unsaved note edits, opening another take, closing the take or leaving the page asks first. A fresh re-analysis with no hand edits doesn't count as unsaved work.

### Keyboard

**?** opens a filterable list of every shortcut (`src/lib/shortcuts.ts`). The
essentials:

| Key | Action |
| --- | --- |
| `Space` | Play / pause (hold + drag to pan) |
| `L` · `[` · `]` | Toggle A–B loop · set loop start · set loop end at the playhead |
| `P` | Show / hide the pitch line at the playhead |
| `V` | Live pitch from the microphone |
| `Shift + ↑/↓` | Octave-shift the selected notes |
| `Delete` / `Backspace` | Remove the selected notes |
| `Ctrl/⌘ + Z` · `Ctrl/⌘ + Shift + Z` | Undo · redo |
| `Ctrl/⌘ + S` · `Ctrl/⌘ + E` · `Ctrl/⌘ + O` | Save project · export · open |

Save, export, open, undo and redo work wherever focus is, sliders included.
Inside a text field, Ctrl/⌘+Z stays the field's own text undo. While a dialog
is open, the app's shortcuts are paused. Esc closes the dialog, and so does
`?` for the shortcut list.

### Hover readout

Hovering anywhere on the roll shows:

- the exact time,
- the **sung** pitch at that moment, as note, cents and Hz (for example `G4 −28¢ 385.7 Hz`), with the cents coloured by how far off they are,
- the note block sounding there (name, average cents, start–end, length, whether it's above the ceiling),
- the sung pitch too, when the view is transposed.

A dot marks the contour point being read. In breath gaps the readout falls back
to the cursor's own pitch, marked *unvoiced*. It stays current while the view
scrolls under a still pointer (follow mode), at no measurable frame cost.

### Demo phrase

`src/audio/demo.ts` renders the melody in an `OfflineAudioContext`. The source
is an oscillator with a glottal-style `PeriodicWave`, with legato glides and
scoops automated on its frequency. Vibrato comes from an LFO that fades in on
held notes, plus a slow random drift on `detune`. The amplitude envelope
shapes phrasing, then a four-formant vowel filter bank ("ah", "oh", "eh"),
breath noise with inhales, and a small feedback-delay room. Four notes are
sung slightly off pitch on purpose. The result is encoded as a 16-bit WAV
`File` and goes through the same decode → worker path as a dropped file. The
detector recovers all 19 notes. The render is cached for the page session, so
a reload of the demo is byte-identical.

### Stability

Checked with Chrome DevTools Protocol over repeated full sessions. Each cycle
loads a 2:49 take, plays on both engines, uses the preview keys, the hover
readout and both dialogs, exports MIDI and a project, runs a live re-analysis
and undoes it, then closes and loads the demo. After forced GC:

- The JS heap and ArrayBuffer stores stay flat.
- Live Web Audio nodes stay constant (from Web Audio lifecycle events).
- No worker survives a closed take, and there is never more than one.
- Every object URL is revoked, both playback and downloads.
- When no take is loaded, the `AudioContext` is suspended.

Fixes from the audit:

- Buffer sources that play to the end are now disconnected.
- The file picker's input is removed on change or cancel. Leftovers in browsers without a `cancel` event are removed before the next pick.
- Export canvases free their backing store right after encoding.
- Undo history drops its oldest steps once the analyses it holds exceed 96 MB.

TypeScript runs `strict` plus `exactOptionalPropertyTypes`,
`noImplicitReturns`, `noImplicitOverride` and no-unused checks, with zero
errors.

## Module map

| Path | What it owns |
| --- | --- |
| `src/types/audio.ts` | Domain types: `AnalysisParams`, `PitchFrame`, `PitchTrack`, `NoteBlock`, `PeakPyramid`, `LoadedAudio` |
| `src/dsp/biquad.ts` | RBJ high/low-pass biquads, zero-phase `vocalBandpass` |
| `src/dsp/fft.ts` | Radix-2 complex FFT (pre-sized, allocation-free per frame) |
| `src/dsp/yin.ts` | `YinDetector`: O(N log N) difference function, CMND, threshold, parabolic interpolation, octave guard |
| `src/dsp/median.ts` | Voicing-aware median filter, short-run removal, edge-jump trimming |
| `src/dsp/segmentation.ts` | Continuous contour → `NoteBlock[]` |
| `src/dsp/analyze.ts` | `analyzePitch()`, the pure end-to-end pipeline. Also `DEFAULT_PARAMS` and `sanitizeParams` |
| `src/dsp/resample.ts`, `peaks.ts` | Downmix, anti-aliased SRC, min/max peak pyramid |
| `src/dsp/pitch.ts`, `pitchTrack.ts` | Hz ↔ MIDI ↔ note names; `getFrame(track, i)` and `frameIndexAt()` |
| `src/workers/` | Worker message protocol and adapter |
| `src/services/analysisClient.ts` | Promise wrapper over the worker (progress, cancel, transfer) |
| `src/services/session.ts` | Orchestration: load → prepare → analyze → store; cancel |
| `src/audio/` | Decoder, native-sample-rate sniffing (WAV/FLAC/MP3/M4A headers), playback transport, demo synth |
| `src/state/store.ts` | Zustand store: status, audio, result, edit doc + history, selection, transpose, params, live state, ceiling, UI flags |
| `src/components/` | Shell (transport, inspector, stage, minimap), upload/progress, summary |
| `src/hooks/canvas.ts` | `useElementSize`, HiDPI `prepareCanvas`, `usePlayhead` (rAF, repaints only when the playhead moves) |
| `src/audio/playback/` | `PlaybackEngine` (rate, loop, latency-compensated clock), buffer/media backends, pure loop math |
| `src/audio/previewSynth.ts` | PeriodicWave oscillator + ADSR voices for the keyboard |
| `src/roll/viewport.ts` | Smooth zoom/pan controller (edge-interpolated, so the cursor anchor stays fixed) |
| `src/roll/renderer.ts` | The rAF renderer: layers, overscan scrolling, ruler, keyboard, DOM overlay, follow mode |
| `src/roll/interaction.ts` | Wheel / pointer / keyboard-key behaviour for plot, ruler and piano |
| `src/roll/geometry.ts` | Keyboard key geometry & hit-testing, visible-note search, ruler steps |
| `src/dsp/key.ts` | Key estimation and movable-do solfège |
| `src/services/transport.ts` | Rate/loop/seek actions that keep store and engine in sync |
| `src/components/roll/` | `PianoRoll` (mounts canvases), `RollToolbar` (incl. undo/redo), `SelectionBar` |
| `src/editing/document.ts` | Immutable edit `Doc`, corrected contour, pure ops: octave, nudge, delete, merge |
| `src/editing/model.ts` | Display model (transposition), range diagnostics, ceiling stats, best-fit transpose |
| `src/services/editing.ts` | Undo/redo history, selection, `edit(kind)`, `useDisplayModel()` |
| `src/services/live.ts` | Debounced live re-analysis / re-segmentation from Inspector params |
| `src/export/midi.ts` | Zero-dependency SMF Type 0 encoder (VLQ, meta, RPN bend range, event ordering) |
| `src/export/midiExport.ts` | Display model → MIDI: transposition, loudness velocity, contour pitch bends |
| `src/export/rollImage.ts` | Annotated piano-roll painter + offscreen PNG renderer (size limits, layout) |
| `src/export/project.ts` | Project format: create, parse/validate, match audio, rebuild the edited `Doc` |
| `src/services/exporter.ts`, `project.ts` | Export and project open/save actions |
| `src/services/filePicker.ts` | Open router (audio vs project), unsaved-work guards, demo loader |
| `src/lib/download.ts`, `fingerprint.ts`, `shortcuts.ts` | Revoking download helper, file fingerprint, shortcut reference |
| `src/components/overlays/`, `export/` | Modal shell (focus trap), shortcuts, confirm, toasts, export dialog |
| `src/roll/palette.ts` | Colours and fonts shared by the renderer and the PNG exporter |

## Data model

The continuous track is columnar: `time`, `freq`, `midi`, `confidence` and
`rmsDb` are `Float32Array`s. They transfer from the worker with zero copy and
are cheap to draw. `getFrame(track, i)` returns the
`{ time, freq, midiFloat, confidence }` view, and `toFrames(track)`
materialises the whole track. Unvoiced frames have `freq = 0` and
`midi = NaN`.

Notes are `{ id, startTime, endTime, midiNote, noteName, avgCentsOffset }` plus
`frameStart`/`frameEnd` (an inclusive index range into the track) and
`meanConfidence`, which link each block to the contour frames under it.

## Parameters

| Param | Default | Meaning |
| --- | --- | --- |
| `minFreqHz` / `maxFreqHz` | 80 / 1100 | Bandpass corners. They also bound the YIN lag search |
| `confidenceThreshold` | 0.15 | YIN absolute threshold on the CMND dip (lower = stricter) |
| `hopSize` | 128 samples (5.8 ms @ 22.05 kHz) | Frame hop |
| `medianFilterWindow` | 5 frames | Jitter and blip removal, applied per voiced run |
| `minNoteDurationMs` | 60 | Shorter segments merge into a neighbour or are dropped |
| `silenceGateDb` | 45 | Frames this many dB below the loudest frame are unvoiced |
| `gapBridgeMs` | 25 | Unvoiced dropouts this short don't split a phrase |

## Design notes

- **FFT YIN.** `d(τ) = Σx² + Σx²(τ) − 2·r(τ)`. The energy terms come from a prefix sum. The cross term is one packed complex FFT (two real signals in one transform).
- **Octave guard.** With the 1.1 kHz top cut, a formant sitting on the 2nd harmonic can make YIN's first dip land on half the true period. If the dip at 2τ is both less than half as deep and at least 0.04 lower in absolute CMND, the guard takes 2τ instead. The tests cover this case.
- **Segmentation.** Each note keeps a running mean. Frames more than 0.6 st away open a *candidate*. The candidate becomes a new note only after it stays self-consistent for `minNoteDurationMs`. Vibrato (tested at ±70 ¢) and scoops therefore stay inside one note, and legato lines split cleanly. Transition frames extend a note's time span but don't bias its pitch.
- **Sample rates.** `decodeAudioData` resamples to the device rate, so the Inspector reads the file's real rate from its header and shows the playback rate separately.
- **Codecs.** Decoding depends on the browser. Some `.m4a` files use Apple Lossless (ALAC), which not every browser decodes. The error card says so.

## Debugging

Append `?debug` to the URL to expose the live objects on `window.__contour`:
`player`, `viewport`, `previewSynth`, `rollHandle` (renderer stats),
`editing`, `exporter`, `project`, `session`, `demo`, `liveDownloadUrls` and
`useStudio`.

## Next iterations (hooks already in place)

- **Drag-to-move notes.** The edit ops are pure functions over `Doc`, so a
  drag gesture only has to emit `nudge`/time-shift ops.
- **Zoomed waveform lane.** Use `pickPeakLevel(pyramid, pixelsWanted)`
  together with the renderer's device-pixel mapping.
- **Audible transposition.** The display model already knows the offset. A
  pitch-shifted playback backend could read it from `useStudio().transpose`.

## License

[MIT](LICENSE) © 2026 llzchff
