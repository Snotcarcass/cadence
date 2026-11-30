/**
 * Background service worker: offscreen lifecycle + message routing.
 * Keeps no transcript data; only the latest status snapshot for popup queries.
 */

import {
  DEFAULT_SETTINGS,
  type ExtensionSettings,
  type ExtensionMessage,
} from './shared/protocol';

interface ListeningState {
  listening: boolean;
  tabId: number | null;
  engineState: string;
  engineMessage: string;
  heardText: string;
  latencyMs: number | null;
  wordCount: number;
  cursorTokenIndex: number;
}

const state: ListeningState = {
  listening: false,
  tabId: null,
  engineState: 'idle',
  engineMessage: '',
  heardText: '',
  latencyMs: null,
  wordCount: 0,
  cursorTokenIndex: -1,
};

function loadSettings(callback: (s: ExtensionSettings) => void): void {
  try {
    // 'sufleurSettings' is the pre-rename key; migrate transparently.
    chrome.storage.local.get(['cadenceSettings', 'sufleurSettings'], (items) => {
      const stored = (items['cadenceSettings'] ??
        items['sufleurSettings']) as Partial<ExtensionSettings> | undefined;
      callback({ ...DEFAULT_SETTINGS, ...stored });
    });
  } catch {
    callback({ ...DEFAULT_SETTINGS });
  }
}

function saveSettings(s: ExtensionSettings): void {
  try {
    chrome.storage.local.set({ cadenceSettings: s });
  } catch {
    // ignore
  }
}

async function ensureOffscreen(): Promise<void> {
  try {
    const has = await chrome.offscreen.hasDocument();
    if (has) return;
  } catch {
    // hasDocument may be unavailable in older Chrome — try create anyway.
  }
  await chrome.offscreen.create({
    url: 'dist/offscreen.html',
    reasons: ['USER_MEDIA'],
    justification: 'Microphone speech recognition for karaoke text highlighting',
  });
}

async function startListening(tabId: number, settings: ExtensionSettings): Promise<void> {
  saveSettings(settings);
  await ensureOffscreen();
  state.listening = true;
  state.tabId = tabId;
  state.engineState = 'loading';
  state.engineMessage = '';
  // Content first (scan + HUD), then offscreen STT.
  try {
    chrome.tabs.sendMessage(tabId, { type: 'CADENCE_CONTENT_START', settings });
  } catch {
    // content script may still be loading; offscreen start will surface errors.
  }
  try {
    chrome.runtime.sendMessage({ type: 'CADENCE_OFFSCREEN_START', tabId, settings });
  } catch {
    // offscreen may not be ready yet; it will pick up on next start.
  }
}

async function stopListening(): Promise<void> {
  const tabId = state.tabId;
  state.listening = false;
  state.tabId = null;
  state.engineState = 'idle';
  try {
    chrome.runtime.sendMessage({ type: 'CADENCE_OFFSCREEN_STOP' });
  } catch {
    // ignore
  }
  if (tabId !== null) {
    try {
      chrome.tabs.sendMessage(tabId, { type: 'CADENCE_CONTENT_STOP' });
    } catch {
      // ignore
    }
  }
}

function snapshot(settings: ExtensionSettings): unknown {
  return {
    type: 'CADENCE_STATE',
    listening: state.listening,
    tabId: state.tabId,
    engineState: state.engineState,
    engineMessage: state.engineMessage,
    heardText: state.heardText,
    latencyMs: state.latencyMs,
    wordCount: state.wordCount,
    cursorTokenIndex: state.cursorTokenIndex,
    settings,
  };
}

chrome.runtime.onInstalled.addListener(() => {
  loadSettings((s) => saveSettings(s));
});

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const msg = message as ExtensionMessage;
  switch (msg.type) {
    case 'CADENCE_POPUP_START': {
      loadSettings((stored) => {
        const merged = { ...stored, ...msg.settings };
        void startListening(msg.tabId, merged).then(() => {
          loadSettings((s) => sendResponse(snapshot(s)));
        });
      });
      return true; // async response
    }
    case 'CADENCE_POPUP_STOP':
      void stopListening();
      break;
    case 'CADENCE_POPUP_GET_STATE':
      loadSettings((s) => sendResponse(snapshot(s)));
      return true;
    case 'CADENCE_CONTENT_STATUS':
      state.heardText = msg.heardText;
      state.latencyMs = msg.latencyMs;
      state.wordCount = msg.wordCount;
      state.cursorTokenIndex = msg.cursorTokenIndex;
      break;
    case 'CADENCE_CONTENT_READY':
      state.wordCount = msg.wordCount;
      break;
    case 'CADENCE_ENGINE_STATE':
      state.engineState = msg.state;
      state.engineMessage = msg.message ?? '';
      break;
    default:
      break;
  }
  return false;
});

// Keyboard shortcut: Alt+Shift+S toggles listening on the active tab.
chrome.commands.onCommand.addListener((command: string) => {
  if (command !== 'toggle-listen') return;
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tabId = tabs[0]?.id;
    if (typeof tabId !== 'number') return;
    if (state.listening && state.tabId === tabId) {
      void stopListening();
    } else {
      loadSettings((s) => void startListening(tabId, s));
    }
  });
});

// If the listening tab navigates away, stop cleanly (content script reloads).
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (state.listening && state.tabId === tabId && changeInfo.url) {
    void stopListening();
  }
});
