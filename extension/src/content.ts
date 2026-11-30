/**
 * Content script: page text extraction + voice alignment + karaoke highlight.
 *
 * Hot path (per interim transcript, synchronous, no await):
 *   message -> VoiceAligner.processTranscript -> PageHighlighter.setActive
 *   -> rAF-throttled auto-scroll. Target: <5ms align+paint after STT interim.
 *
 * The STT engine itself lives in the offscreen document (mic access +
 * Web Speech / Deepgram WebSocket); transcripts arrive via
 * chrome.tabs.sendMessage from offscreen.
 */

import { VoiceAligner } from '../../src/core/aligner';
import type { AlignmentResult } from '../../src/core/types';
import {
  extractPageText,
  tokenIndexAtOffset,
  type DomToken,
} from './shared/domExtractor';
import { PageHighlighter, injectHighlightStyles } from './shared/highlighter';
import {
  DEFAULT_SETTINGS,
  type ExtensionSettings,
  type ExtensionMessage,
} from './shared/protocol';

interface HudRefs {
  host: HTMLElement;
  root: ShadowRoot;
  statusDot: HTMLElement;
  statusText: HTMLElement;
  heardText: HTMLElement;
  metaText: HTMLElement;
  stopBtn: HTMLButtonElement;
  rescanBtn: HTMLButtonElement;
  hideBtn: HTMLButtonElement;
}

let settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
let aligner: VoiceAligner | null = null;
let pageTokens: DomToken[] = [];
let highlighter: PageHighlighter | null = null;
let listening = false;
let lastResult: AlignmentResult | null = null;
let lastHeardText = '';
let lastLatencyMs: number | null = null;
let hud: HudRefs | null = null;
let hudVisible = true;
let mutationTimer: number | null = null;
let pageDirty = false;

function loadSettings(): void {
  try {
    // 'sufleurSettings' is the pre-rename key; migrate transparently.
    chrome.storage.local.get(['cadenceSettings', 'sufleurSettings'], (items) => {
      const stored = (items['cadenceSettings'] ??
        items['sufleurSettings']) as Partial<ExtensionSettings> | undefined;
      if (stored) settings = { ...DEFAULT_SETTINGS, ...stored };
      applySettings();
    });
  } catch {
    applySettings();
  }
}

function applySettings(): void {
  injectHighlightStyles({ active: settings.activeColor, spoken: settings.spokenColor });
  highlighter?.setAutoScroll(settings.autoScroll);
  if (hud) hud.host.style.display = settings.showHud && hudVisible ? '' : 'none';
}

function scanPage(): void {
  const extracted = extractPageText(document.body);
  pageTokens = extracted.tokens;
  aligner = new VoiceAligner(extracted.rawScript, { ignoreStageDirections: false });
  lastResult = null;
  pageDirty = false;
  highlighter?.clearAll();
  updateHudMeta();
  try {
    chrome.runtime.sendMessage({ type: 'CADENCE_CONTENT_READY', wordCount: pageTokens.length });
  } catch {
    // background not listening yet
  }
}

function handleTranscript(text: string, isFinal: boolean, utteranceId: number, sentAt: number): void {
  const t0 = performance.now();
  lastHeardText = text;
  if (!aligner || pageTokens.length === 0) {
    updateHudHeard();
    return;
  }
  // Synchronous align — no await in hot path.
  const result = aligner.processTranscript({ text, isFinal, utteranceId });
  lastResult = result;

  const cursor = result.tokenIndex;
  if (cursor >= 0 && cursor < pageTokens.length) {
    highlighter?.setActive(pageTokens[cursor]);
    highlighter?.markSpokenUpTo(pageTokens, cursor);
    const nextIdx = cursor + 1;
    highlighter?.setNext(nextIdx < pageTokens.length ? pageTokens[nextIdx] : null);
    highlighter?.requestScrollToActive(pageTokens[cursor]);
  } else if (cursor < 0) {
    highlighter?.setActive(null);
    highlighter?.setNext(pageTokens.length > 0 ? pageTokens[0] : null);
  }

  // Latency = STT send -> highlight applied (excludes STT inference itself).
  // Paint happens on next frame; report transit + align + one frame budget.
  const alignMs = performance.now() - t0;
  const transitMs = Math.max(0, Date.now() - sentAt);
  lastLatencyMs = Math.round((transitMs + alignMs + 16.7) * 10) / 10;
  updateHudHeard();
  updateHudMeta();
  reportStatus();
}

function reportStatus(): void {
  try {
    chrome.runtime.sendMessage({
      type: 'CADENCE_CONTENT_STATUS',
      listening,
      status: lastResult?.status ?? 'idle',
      heardText: lastHeardText,
      latencyMs: lastLatencyMs,
      wordCount: pageTokens.length,
      cursorTokenIndex: lastResult?.tokenIndex ?? -1,
    });
  } catch {
    // ignore
  }
}

function seekToToken(tokenIndex: number): void {
  if (!aligner) return;
  const result = aligner.seekToToken(tokenIndex);
  lastResult = result;
  highlighter?.clearSpoken();
  if (tokenIndex >= 0 && tokenIndex < pageTokens.length) {
    highlighter?.setActive(pageTokens[tokenIndex]);
    highlighter?.markSpokenUpTo(pageTokens, tokenIndex);
    highlighter?.requestScrollToActive(pageTokens[tokenIndex]);
  }
  reportStatus();
}

function startListening(): void {
  listening = true;
  if (pageTokens.length === 0) scanPage();
  aligner?.reset();
  highlighter?.clearAll();
  highlighter?.setNext(pageTokens.length > 0 ? pageTokens[0] : null);
  updateHudMeta();
  reportStatus();
}

function stopListening(): void {
  listening = false;
  highlighter?.clearAll();
  updateHudMeta();
  reportStatus();
}

// ── HUD (shadow DOM, isolated from page CSS) ─────────────────────────────

function createHud(): void {
  if (hud) return;
  const host = document.createElement('div');
  host.setAttribute('data-cadence-hud', 'true');
  host.style.cssText =
    'position:fixed;right:12px;bottom:12px;z-index:2147483647;max-width:min(360px,calc(100vw - 24px));';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    .pill { font: 12px/1.4 system-ui, -apple-system, sans-serif; background: rgba(9,11,14,0.92);
      color: #e5e7eb; border: 1px solid rgba(255,255,255,0.14); border-radius: 12px;
      padding: 8px 10px; box-shadow: 0 8px 24px rgba(0,0,0,0.35); backdrop-filter: blur(8px); }
    .row { display: flex; align-items: center; gap: 8px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #6b7280; flex: none; }
    .dot.on { background: #22c55e; box-shadow: 0 0 6px #22c55e; }
    .dot.err { background: #ef4444; }
    .status { font-weight: 600; }
    .heard { margin-top: 4px; color: #9ca3af; white-space: nowrap; overflow: hidden;
      text-overflow: ellipsis; max-width: 320px; }
    .meta { margin-top: 2px; color: #6b7280; font-size: 11px; }
    button { font: inherit; font-size: 11px; padding: 4px 8px; border-radius: 8px;
      border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.08);
      color: #e5e7eb; cursor: pointer; }
    button:hover { background: rgba(255,255,255,0.16); }
    .spacer { flex: 1; }
  `;
  const pill = document.createElement('div');
  pill.className = 'pill';
  pill.innerHTML =
    '<div class="row"><span class="dot"></span><span class="status">Cadence idle</span>' +
    '<span class="spacer"></span><button data-act="rescan" title="Rescan page text">Rescan</button>' +
    '<button data-act="stop" title="Stop listening">Stop</button>' +
    '<button data-act="hide" title="Hide HUD">×</button></div>' +
    '<div class="heard">—</div><div class="meta">—</div>';
  root.appendChild(style);
  root.appendChild(pill);
  document.body.appendChild(host);

  const statusDot = pill.querySelector('.dot') as HTMLElement;
  const statusText = pill.querySelector('.status') as HTMLElement;
  const heardText = pill.querySelector('.heard') as HTMLElement;
  const metaText = pill.querySelector('.meta') as HTMLElement;
  const stopBtn = pill.querySelector('[data-act="stop"]') as HTMLButtonElement;
  const rescanBtn = pill.querySelector('[data-act="rescan"]') as HTMLButtonElement;
  const hideBtn = pill.querySelector('[data-act="hide"]') as HTMLButtonElement;

  stopBtn.addEventListener('click', () => {
    try {
      chrome.runtime.sendMessage({ type: 'CADENCE_POPUP_STOP' });
    } catch {
      stopListening();
    }
  });
  rescanBtn.addEventListener('click', () => {
    scanPage();
    if (listening) {
      aligner?.reset();
      highlighter?.clearAll();
    }
  });
  hideBtn.addEventListener('click', () => {
    hudVisible = false;
    host.style.display = 'none';
  });

  hud = { host, root, statusDot, statusText, heardText, metaText, stopBtn, rescanBtn, hideBtn };
  applySettings();
}

function updateHudHeard(): void {
  if (!hud) return;
  hud.heardText.textContent = lastHeardText ? `“${lastHeardText}”` : '—';
}

function updateHudMeta(): void {
  if (!hud) return;
  const status = lastResult?.status ?? 'idle';
  hud.statusDot.className = `dot${listening ? ' on' : ''}`;
  hud.statusText.textContent = listening ? `Cadence · ${status}` : 'Cadence idle';
  const cursor = lastResult?.tokenIndex ?? -1;
  const lat = lastLatencyMs !== null ? ` · ${lastLatencyMs}ms` : '';
  const dirty = pageDirty ? ' · page changed — Rescan' : '';
  hud.metaText.textContent = `${pageTokens.length} words · word ${cursor >= 0 ? cursor + 1 : '—'}${lat}${dirty}`;
}

// ── Click-to-seek ─────────────────────────────────────────────────────────

function onDocumentClick(e: MouseEvent): void {
  if (!listening || !aligner) return;
  const target = e.target as Node | null;
  if (!target) return;
  // Ignore clicks inside HUD host.
  if (hud && hud.host.contains(target)) return;
  let textNode: Text | null = null;
  let offset = 0;
  if (target instanceof Text) {
    textNode = target;
    offset = e.offsetX; // fallback; refined below via caretRangeFromPoint
  } else if (target instanceof HTMLElement) {
    // Use caret position for precise word lookup.
    const doc = document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    if (doc.caretRangeFromPoint) {
      const r = doc.caretRangeFromPoint(e.clientX, e.clientY);
      if (r && r.startContainer instanceof Text) {
        textNode = r.startContainer;
        offset = r.startOffset;
      }
    } else if (doc.caretPositionFromPoint) {
      const pos = doc.caretPositionFromPoint(e.clientX, e.clientY);
      if (pos && pos.offsetNode instanceof Text) {
        textNode = pos.offsetNode;
        offset = pos.offset;
      }
    }
    if (!textNode) {
      // Fall back to first text child.
      const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
      const first = walker.nextNode();
      if (first instanceof Text) {
        textNode = first;
        offset = 0;
      }
    }
  }
  if (!textNode) return;
  const idx = tokenIndexAtOffset(pageTokens, textNode, offset);
  if (idx >= 0) seekToToken(idx);
}

// ── Page-change detection (never rescan mid-utterance) ───────────────────

function observeMutations(): void {
  const observer = new MutationObserver(() => {
    if (mutationTimer !== null) clearTimeout(mutationTimer);
    mutationTimer = window.setTimeout(() => {
      mutationTimer = null;
      if (!listening) {
        scanPage();
      } else {
        pageDirty = true;
        updateHudMeta();
      }
    }, 800);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}

// ── Message routing ───────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message: unknown) => {
  const msg = message as ExtensionMessage;
  switch (msg.type) {
    case 'CADENCE_TRANSCRIPT':
      handleTranscript(msg.text, msg.isFinal, msg.utteranceId, msg.sentAt);
      break;
    case 'CADENCE_ENGINE_STATE':
      if (hud) {
        hud.statusDot.className =
          `dot${msg.state === 'listening' ? ' on' : msg.state === 'error' || msg.state === 'unsupported' ? ' err' : ''}`;
        hud.statusText.textContent = `Cadence · ${msg.state}${msg.message ? ` — ${msg.message}` : ''}`;
      }
      break;
    case 'CADENCE_CONTENT_START':
      settings = { ...settings, ...msg.settings };
      applySettings();
      startListening();
      break;
    case 'CADENCE_CONTENT_STOP':
      stopListening();
      break;
    case 'CADENCE_CONTENT_RESCAN':
      scanPage();
      if (listening) {
        aligner?.reset();
        highlighter?.clearAll();
      }
      break;
    case 'CADENCE_CONTENT_SETTINGS':
      settings = { ...settings, ...msg.settings };
      applySettings();
      break;
    case 'CADENCE_CONTENT_SEEK':
      seekToToken(msg.tokenIndex);
      break;
    default:
      break;
  }
});

// ── Boot ──────────────────────────────────────────────────────────────────

loadSettings();
highlighter = new PageHighlighter();
injectHighlightStyles({ active: settings.activeColor, spoken: settings.spokenColor });
createHud();
scanPage();
observeMutations();
document.addEventListener('click', onDocumentClick, true);
