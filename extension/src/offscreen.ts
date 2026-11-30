/**
 * Offscreen document: STT host (mic access + speech engines).
 *
 * Why offscreen? Service workers cannot access the mic, and page CSP can
 * block AudioWorklet/WebSocket setup in content scripts. The offscreen
 * document has a clean CSP and survives popup close + tab switches.
 *
 * Latency: transcripts are forwarded to the content script via a single
 * chrome.tabs.sendMessage hop (no background relay, no storage reads).
 * Engine choice:
 * - web-speech (default): browser-native interim results, lowest latency.
 * - deepgram-cloud: BYOK WebSocket streaming, best accuracy, ~200-400ms.
 */

import { DeepgramCloudEngine } from '../../src/speech/deepgramEngine';
import { WebSpeechEngine } from '../../src/speech/webSpeechEngine';
import type { SpeechEngine } from '../../src/speech/types';
import type { ExtensionMessage } from './shared/protocol';

let engine: SpeechEngine | null = null;
let targetTabId: number | null = null;
let running = false;

function sendToTab(message: unknown): void {
  if (targetTabId === null) return;
  try {
    chrome.tabs.sendMessage(targetTabId, message, () => {
      // Tab closed/navigated mid-session: stop cleanly.
      if (chrome.runtime.lastError) {
        void stopEngine();
        try {
          chrome.runtime.sendMessage({ type: 'CADENCE_POPUP_STOP' });
        } catch {
          // ignore
        }
      }
    });
  } catch {
    // ignore
  }
}

function sendState(state: 'loading' | 'listening' | 'error' | 'idle' | 'unsupported', message?: string): void {
  sendToTab({ type: 'CADENCE_ENGINE_STATE', state, message });
  try {
    chrome.runtime.sendMessage({ type: 'CADENCE_ENGINE_STATE', state, message });
  } catch {
    // ignore
  }
}

async function startEngine(tabId: number, settings: {
  language: string;
  engine: string;
  deepgramApiKey: string;
  deepgramModel: string;
}): Promise<void> {
  await stopEngine();
  targetTabId = tabId;
  running = true;

  const kind: 'web-speech' | 'deepgram-cloud' =
    settings.engine === 'deepgram-cloud' ? 'deepgram-cloud' : 'web-speech';
  engine = kind === 'deepgram-cloud' ? new DeepgramCloudEngine() : new WebSpeechEngine();

  const config = {
    kind: kind as 'web-speech' | 'deepgram-cloud',
    language: settings.language || 'en-US',
    hfModelId: '',
    hfCustomModelId: '',
    hfDevice: 'auto' as const,
    deepgramApiKey: settings.deepgramApiKey || '',
    deepgramModel: settings.deepgramModel || 'nova-2',
    customEndpointUrl: '',
    customApiKey: '',
    customModel: '',
    voskModelId: '',
    voskModelUrl: '',
    demoVoiceURI: '',
    demoRate: 1,
  };

  await engine.start(config, {
    onTranscript: (update) => {
      if (!running) return;
      sendToTab({
        type: 'CADENCE_TRANSCRIPT',
        text: update.text,
        isFinal: update.isFinal,
        utteranceId: update.utteranceId,
        sentAt: Date.now(),
      });
    },
    onStateChange: (state, message) => {
      sendState(state, message);
    },
    onAudioLevel: () => {
      // VU meter intentionally unused in extension (avoids double mic lock
      // with Web Speech; Deepgram path already captures PCM internally).
    },
    onError: (msg) => {
      sendState('error', msg);
    },
  });
}

async function stopEngine(): Promise<void> {
  running = false;
  if (engine) {
    try {
      await engine.stop();
    } catch {
      // ignore
    }
    engine = null;
  }
  targetTabId = null;
}

chrome.runtime.onMessage.addListener((message: unknown) => {
  const msg = message as ExtensionMessage;
  if (msg.type === 'CADENCE_OFFSCREEN_START') {
    void startEngine(msg.tabId, msg.settings);
  } else if (msg.type === 'CADENCE_OFFSCREEN_STOP') {
    void stopEngine();
  }
});
