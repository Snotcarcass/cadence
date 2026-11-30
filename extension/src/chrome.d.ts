/**
 * Minimal Chrome MV3 API typings for the extension (avoids @types/chrome dep).
 * Only the surface used by Cadence Karaoke is declared.
 */

declare namespace chrome {
  interface RuntimeMessageSender {
    tab?: { id?: number; url?: string };
    url?: string;
  }
  interface Runtime {
    onInstalled: {
      addListener(callback: () => void): void;
    };
    sendMessage(message: unknown, callback?: (response: unknown) => void): void;
    onMessage: {
      addListener(
        callback: (
          message: unknown,
          sender: RuntimeMessageSender,
          sendResponse: (response?: unknown) => void,
        ) => void,
      ): void;
      removeListener(
        callback: (
          message: unknown,
          sender: RuntimeMessageSender,
          sendResponse: (response?: unknown) => void,
        ) => void,
      ): void;
    };
    lastError?: { message?: string };
    getURL(path: string): string;
  }
  interface StorageArea {
    get(
      keys: string | string[] | null,
      callback: (items: Record<string, unknown>) => void,
    ): void;
    set(items: Record<string, unknown>, callback?: () => void): void;
  }
  interface Storage {
    local: StorageArea;
  }
  interface Tabs {
    query(
      queryInfo: Record<string, unknown>,
      callback: (tabs: Array<{ id?: number; url?: string; active?: boolean }>) => void,
    ): void;
    sendMessage(
      tabId: number,
      message: unknown,
      callback?: (response: unknown) => void,
    ): void;
    onUpdated: {
      addListener(
        callback: (
          tabId: number,
          changeInfo: { url?: string; status?: string },
          tab: { id?: number; url?: string },
        ) => void,
      ): void;
    };
    onActivated: {
      addListener(callback: (info: { tabId: number }) => void): void;
    };
  }
  interface Offscreen {
    create(options: {
      url: string;
      reasons: string[];
      justification: string;
    }): Promise<void>;
    hasDocument(): Promise<boolean>;
    close(): Promise<void>;
  }
  interface Commands {
    onCommand: {
      addListener(callback: (command: string) => void): void;
    };
  }
  interface Action {
    onClicked?: unknown;
  }
  const runtime: Runtime;
  const storage: Storage;
  const tabs: Tabs;
  const offscreen: Offscreen;
  const commands: Commands;
  const action: Action;
}

/** CSS Custom Highlight API (Chrome 105+, Safari 17.4+, Firefox 140+) */
interface Highlight extends Set<Range> {
  priority?: number;
}
/* eslint-disable no-var */
declare var Highlight: {
  prototype: Highlight;
  new (...ranges: Range[]): Highlight;
};
interface CSSNamespace {
  highlights: Map<string, Highlight>;
}
declare var CSS: CSSNamespace;
/* eslint-enable no-var */
