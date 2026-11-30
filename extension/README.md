# Cadence Karaoke — Speak & Highlight (Browser Extension)

Highlights web-page text word-by-word **as you speak it aloud** — karaoke-style reading on any article, doc, or page. Built on the Sufleur `VoiceAligner` core (3-zone repeat/jump recovery) with a lowest-latency pipeline.

## Install (load unpacked)

```bash
npm install --ignore-scripts   # if node_modules is missing
npm run build:extension        # -> extension/dist/
```

Then in Chrome/Edge:

1. Open `chrome://extensions` (or `edge://extensions`)
2. Enable **Developer mode**
3. **Load unpacked** → select the `extension/` folder
4. Pin **Cadence Karaoke**, open any article/page, click the toolbar icon → **Start listening**

> `extension/dist/` is a build artifact (gitignored). Re-run `npm run build:extension` after code changes. For live rebuilds: `npm run dev:extension`.

## Use

- **Start/Stop**: popup button, or `Alt+Shift+S` on the active tab.
- **Click any word** while listening to jump the cursor there.
- **Rescan**: re-reads page text (auto when idle; manual when the page changed mid-session).
- **HUD**: bottom-right pill shows status, heard text, word position, and align+paint latency (`ms`).
- **Engines**:
  - **Web Speech (default, fastest)** — browser-native interim results, no key, no extra network hop. Chrome/Edge recommended.
  - **Deepgram Live (BYOK)** — paste a Deepgram key in the popup (stored only in `chrome.storage.local`). Best accuracy; ~200–400 ms.
- **Languages**: 12 locales in the popup (en-US/GB/AU, ru-RU, de-DE, fr-FR, es-ES, it-IT, pt-BR, uk-UA, pl-PL, ja-JP).
- **Highlight**: active word (yellow), spoken words (grey), next-word preview (faint). Colors + auto-scroll toggles in the popup.

## Lowest-latency architecture

| Stage | Choice | Why it's fast |
|---|---|---|
| STT | Web Speech `interimResults=true, continuous=true, maxAlternatives=1` | Interim hypotheses stream in ~100–300 ms; no audio upload, no chunking. Deepgram alternative streams 16 kHz PCM16 with 300 ms endpointing. |
| Transport | Offscreen → content via **one** `chrome.tabs.sendMessage` hop | No background relay, no `chrome.storage` reads in the hot path. Offscreen survives popup close. |
| Align | `VoiceAligner` **fast path** + lazy repeat probe | 1–2 fresh words matching the next units advance in O(1) (~3 similarity checks vs ~600 in the full window search). The Zone-2 repeat window is only computed when a skip ≥2 or a miss could change the outcome — halving common-case work. |
| Highlight | **CSS Custom Highlight API**, persistent `Highlight` objects | Zero DOM mutation (no split/wrap, no layout thrash). Active word is `clear()+add()` O(1); spoken ranges are added incrementally, never rebuilt. Fallback `<mark>` mode (active word only) when the API is missing. |
| Scroll | rAF-throttled, `behavior:auto`, center-band check | `getBoundingClientRect` only when the active word leaves the 25–75% viewport band. Instant scroll — smooth animation would add perceived latency. |
| Page scan | One `TreeWalker` pass, cached token→Range map | Tokenization happens once per scan, never per interim. Click-to-seek is a binary search over the cache. |
| Bundle | esbuild IIFE, minified, no framework | Content script ~26 KB — fast parse, no React overhead in the page. |

**Latency budget** (typical, Chrome): STT interim 100–300 ms + transport ~1–3 ms + align <1 ms (fast path) + paint ≤16.7 ms. The HUD `ms` readout shows transport+align+one frame.

## Files

```
extension/
  manifest.json          MV3 manifest (content script, offscreen, commands)
  build.mjs              esbuild bundler (content/background/offscreen/popup -> dist/)
  icons/                 toolbar icons (copied from PWA icons; replace for store)
  src/
    content.ts           page scan + align + highlight + HUD + click-to-seek
    offscreen.ts         STT host (Web Speech / Deepgram) + transcript relay
    background.ts        service worker: offscreen lifecycle + routing + Alt+Shift+S
    popup.ts/html/css    vanilla popup UI (no framework)
    shared/
      protocol.ts        message types + settings (hot path carries only text+ids)
      domExtractor.ts    TreeWalker text extraction, 1:1 with aligner tokenizer
      highlighter.ts     Highlight-API wrapper + fallback + auto-scroll
```

## Troubleshooting

- **No highlight / “0 words”**: the page has little visible text, or content script didn't inject (try `chrome://extensions` → Reload, then refresh the page). Click **Rescan**.
- **Mic blocked**: allow mic for the extension in `chrome://extensions` → Cadence Karaoke → Site settings. Web Speech needs mic permission on first Start.
- **Web Speech unsupported** (e.g. Firefox): switch to **Deepgram Live** in the popup and add a BYOK key.
- **Cursor stuck / jumped**: speak the next few words clearly — Zone 3 recovers after 3+ unmatched words. Click the target word to seek manually.
- **Page changed mid-session**: HUD shows “page changed — Rescan”. We never rescan mid-utterance (it would reset the cursor).

## Privacy

- Web Speech mode: audio is processed by the browser's speech service; transcripts stay in the extension.
- Deepgram mode: audio streams directly browser→Deepgram over WebSocket with your key. No Sufleur backend exists.
- Keys live only in `chrome.storage.local`. No analytics, no tracking.
