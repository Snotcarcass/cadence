/**
 * Popup UI (vanilla, no framework — keeps popup open fast and light).
 */

import {
  DEFAULT_SETTINGS,
  SUPPORTED_LANGUAGES,
  type ExtensionSettings,
} from './shared/protocol';

interface StateSnapshot {
  listening: boolean;
  tabId: number | null;
  engineState: string;
  engineMessage: string;
  heardText: string;
  latencyMs: number | null;
  wordCount: number;
  cursorTokenIndex: number;
  settings: ExtensionSettings;
}

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el;
}

let settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
let snapshot: StateSnapshot | null = null;
let activeTabId: number | null = null;

function getActiveTab(cb: (id: number | null) => void): void {
  try {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const id = tabs[0]?.id;
      cb(typeof id === 'number' ? id : null);
    });
  } catch {
    cb(null);
  }
}

function loadSettings(): void {
  try {
    // 'sufleurSettings' is the pre-rename key; migrate transparently.
    chrome.storage.local.get(['cadenceSettings', 'sufleurSettings'], (items) => {
      const stored = (items['cadenceSettings'] ??
        items['sufleurSettings']) as Partial<ExtensionSettings> | undefined;
      settings = { ...DEFAULT_SETTINGS, ...stored };
      syncForm();
    });
  } catch {
    syncForm();
  }
}

function readForm(): ExtensionSettings {
  const engineSel = $('engineSel') as HTMLSelectElement;
  const langSel = $('langSel') as HTMLSelectElement;
  const dgKey = $('dgKey') as HTMLInputElement;
  const dgModel = $('dgModel') as HTMLInputElement;
  const activeColor = $('activeColor') as HTMLInputElement;
  const spokenColor = $('spokenColor') as HTMLInputElement;
  const autoScroll = $('autoScroll') as HTMLInputElement;
  const showHud = $('showHud') as HTMLInputElement;
  return {
    ...settings,
    engine: engineSel.value === 'deepgram-cloud' ? 'deepgram-cloud' : 'web-speech',
    language: langSel.value || 'en-US',
    deepgramApiKey: dgKey.value.trim(),
    deepgramModel: dgModel.value.trim() || 'nova-2',
    activeColor: activeColor.value,
    spokenColor: spokenColor.value,
    autoScroll: autoScroll.checked,
    showHud: showHud.checked,
  };
}

function syncForm(): void {
  const engineSel = $('engineSel') as HTMLSelectElement;
  const langSel = $('langSel') as HTMLSelectElement;
  const dgKey = $('dgKey') as HTMLInputElement;
  const dgModel = $('dgModel') as HTMLInputElement;
  const activeColor = $('activeColor') as HTMLInputElement;
  const spokenColor = $('spokenColor') as HTMLInputElement;
  const autoScroll = $('autoScroll') as HTMLInputElement;
  const showHud = $('showHud') as HTMLInputElement;
  const deepgramFields = $('deepgramFields');

  if (langSel.options.length === 0) {
    for (const l of SUPPORTED_LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = l.code;
      opt.textContent = l.label;
      langSel.appendChild(opt);
    }
  }
  engineSel.value = settings.engine;
  langSel.value = settings.language;
  dgKey.value = settings.deepgramApiKey;
  dgModel.value = settings.deepgramModel;
  activeColor.value = settings.activeColor;
  spokenColor.value = settings.spokenColor;
  autoScroll.checked = settings.autoScroll;
  showHud.checked = settings.showHud;
  deepgramFields.hidden = settings.engine !== 'deepgram-cloud';
}

function render(): void {
  const pill = $('statePill');
  const heard = $('heardBox');
  const meta = $('metaLine');
  const toggle = $('toggleBtn') as HTMLButtonElement;
  const err = $('errorLine');

  const listening = snapshot?.listening ?? false;
  const engineState = snapshot?.engineState ?? 'idle';
  pill.textContent = listening ? engineState : 'Idle';
  pill.className = `pill ${listening ? (engineState === 'error' ? 'error' : engineState === 'loading' ? 'loading' : 'listening') : 'idle'}`;
  toggle.textContent = listening ? '■ Stop listening' : '▶ Start listening';
  toggle.className = listening ? 'primary stop' : 'primary';

  heard.textContent = snapshot?.heardText ? `“${snapshot.heardText}”` : '—';
  const wc = snapshot?.wordCount ?? 0;
  const cur = snapshot?.cursorTokenIndex ?? -1;
  const lat = snapshot?.latencyMs !== null && snapshot?.latencyMs !== undefined ? ` · ${snapshot.latencyMs}ms` : '';
  meta.textContent = `${wc} words · word ${cur >= 0 ? cur + 1 : '—'}${lat}`;

  const msg = snapshot?.engineMessage ?? '';
  if (msg && (engineState === 'error' || engineState === 'unsupported')) {
    err.hidden = false;
    err.textContent = msg;
  } else {
    err.hidden = true;
    err.textContent = '';
  }
}

function refreshState(): void {
  try {
    chrome.runtime.sendMessage({ type: 'CADENCE_POPUP_GET_STATE' }, (response) => {
      if (response && typeof response === 'object') {
        snapshot = response as StateSnapshot;
        render();
      }
    });
  } catch {
    // background warming up
  }
}

function onToggle(): void {
  if (snapshot?.listening) {
    try {
      chrome.runtime.sendMessage({ type: 'CADENCE_POPUP_STOP' });
    } catch {
      // ignore
    }
    window.setTimeout(refreshState, 300);
    return;
  }
  settings = readForm();
  try {
    chrome.storage.local.set({ cadenceSettings: settings });
  } catch {
    // ignore
  }
  getActiveTab((tabId) => {
    if (tabId === null) {
      const err = $('errorLine');
      err.hidden = false;
      err.textContent = 'No active tab found.';
      return;
    }
    activeTabId = tabId;
    try {
      chrome.runtime.sendMessage({ type: 'CADENCE_POPUP_START', tabId, settings }, () => {
        window.setTimeout(refreshState, 400);
      });
    } catch {
      // ignore
    }
  });
}

function onRescan(): void {
  const tabId = snapshot?.tabId ?? activeTabId;
  if (tabId === null) {
    getActiveTab((id) => {
      if (id !== null) {
        try {
          chrome.tabs.sendMessage(id, { type: 'CADENCE_CONTENT_RESCAN' });
        } catch {
          // ignore
        }
      }
    });
    return;
  }
  try {
    chrome.tabs.sendMessage(tabId, { type: 'CADENCE_CONTENT_RESCAN' });
  } catch {
    // ignore
  }
}

function init(): void {
  loadSettings();
  getActiveTab((id) => {
    activeTabId = id;
  });
  refreshState();
  ($('toggleBtn') as HTMLButtonElement).addEventListener('click', onToggle);
  ($('rescanBtn') as HTMLButtonElement).addEventListener('click', onRescan);
  ($('engineSel') as HTMLSelectElement).addEventListener('change', () => {
    settings = readForm();
    syncForm();
    try {
      chrome.storage.local.set({ cadenceSettings: settings });
    } catch {
      // ignore
    }
  });
  for (const id of ['langSel', 'dgKey', 'dgModel', 'activeColor', 'spokenColor', 'autoScroll', 'showHud']) {
    $(id).addEventListener('change', () => {
      settings = readForm();
      try {
        chrome.storage.local.set({ cadenceSettings: settings });
      } catch {
        // ignore
      }
      // Push highlight settings live to the page.
      const tabId = snapshot?.tabId ?? activeTabId;
      if (tabId !== null) {
        try {
          chrome.tabs.sendMessage(tabId, { type: 'CADENCE_CONTENT_SETTINGS', settings });
        } catch {
          // ignore
        }
      }
    });
  }
  // Live status while popup is open.
  chrome.runtime.onMessage.addListener((message: unknown) => {
    const msg = message as { type?: string };
    if (msg.type === 'CADENCE_ENGINE_STATE' || msg.type === 'CADENCE_CONTENT_STATUS') {
      refreshState();
    }
  });
  window.setInterval(refreshState, 1000);
}

init();
