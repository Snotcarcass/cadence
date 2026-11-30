/**
 * Shared message protocol + settings for Cadence Karaoke extension.
 *
 * Hot-path rule: transcript messages carry ONLY {text, isFinal, utteranceId}
 * plus a sender timestamp. No storage reads, no async work in the handler —
 * content script aligns + highlights synchronously on receipt.
 */

export type EngineKind = 'web-speech' | 'deepgram-cloud';

export interface ExtensionSettings {
  language: string;
  engine: EngineKind;
  deepgramApiKey: string;
  deepgramModel: string;
  activeColor: string;
  spokenColor: string;
  autoScroll: boolean;
  showHud: boolean;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  language: 'en-US',
  engine: 'web-speech',
  deepgramApiKey: '',
  deepgramModel: 'nova-2',
  activeColor: '#facc15',
  spokenColor: '#94a3b8',
  autoScroll: true,
  showHud: true,
};

export const SUPPORTED_LANGUAGES = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'en-AU', label: 'English (Australia)' },
  { code: 'ru-RU', label: 'Russian (Русский)' },
  { code: 'de-DE', label: 'German (Deutsch)' },
  { code: 'fr-FR', label: 'French (Français)' },
  { code: 'es-ES', label: 'Spanish (Español)' },
  { code: 'it-IT', label: 'Italian (Italiano)' },
  { code: 'pt-BR', label: 'Portuguese (BR)' },
  { code: 'uk-UA', label: 'Ukrainian (Українська)' },
  { code: 'pl-PL', label: 'Polish (Polski)' },
  { code: 'ja-JP', label: 'Japanese (日本語)' },
] as const;

// ── Messages ──────────────────────────────────────────────────────────────

/** Popup -> Background */
export interface PopupStartMessage {
  type: 'CADENCE_POPUP_START';
  tabId: number;
  settings: ExtensionSettings;
}
export interface PopupStopMessage {
  type: 'CADENCE_POPUP_STOP';
}
export interface PopupGetStateMessage {
  type: 'CADENCE_POPUP_GET_STATE';
}

/** Background -> Offscreen */
export interface OffscreenStartMessage {
  type: 'CADENCE_OFFSCREEN_START';
  tabId: number;
  settings: ExtensionSettings;
}
export interface OffscreenStopMessage {
  type: 'CADENCE_OFFSCREEN_STOP';
}

/** Offscreen -> Content (hot path) */
export interface TranscriptMessage {
  type: 'CADENCE_TRANSCRIPT';
  text: string;
  isFinal: boolean;
  utteranceId: number;
  sentAt: number;
}
export interface EngineStateMessage {
  type: 'CADENCE_ENGINE_STATE';
  state: 'loading' | 'listening' | 'error' | 'idle' | 'unsupported';
  message?: string;
}

/** Content -> Background (status for popup queries) */
export interface ContentStatusMessage {
  type: 'CADENCE_CONTENT_STATUS';
  listening: boolean;
  status: string;
  heardText: string;
  latencyMs: number | null;
  wordCount: number;
  cursorTokenIndex: number;
}
export interface ContentReadyMessage {
  type: 'CADENCE_CONTENT_READY';
  wordCount: number;
}

/** Background -> Content */
export interface ContentStartMessage {
  type: 'CADENCE_CONTENT_START';
  settings: ExtensionSettings;
}
export interface ContentStopMessage {
  type: 'CADENCE_CONTENT_STOP';
}
export interface ContentRescanMessage {
  type: 'CADENCE_CONTENT_RESCAN';
}
export interface ContentSettingsMessage {
  type: 'CADENCE_CONTENT_SETTINGS';
  settings: ExtensionSettings;
}
export interface ContentSeekMessage {
  type: 'CADENCE_CONTENT_SEEK';
  tokenIndex: number;
}

/** Background -> Popup (state snapshot) */
export interface StateSnapshotMessage {
  type: 'CADENCE_STATE';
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

export type ExtensionMessage =
  | PopupStartMessage
  | PopupStopMessage
  | PopupGetStateMessage
  | OffscreenStartMessage
  | OffscreenStopMessage
  | TranscriptMessage
  | EngineStateMessage
  | ContentStatusMessage
  | ContentReadyMessage
  | ContentStartMessage
  | ContentStopMessage
  | ContentRescanMessage
  | ContentSettingsMessage
  | ContentSeekMessage
  | StateSnapshotMessage;
