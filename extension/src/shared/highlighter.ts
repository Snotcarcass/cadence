/**
 * Zero-DOM-mutation highlighter built on the CSS Custom Highlight API.
 *
 * Why this is the lowest-latency option:
 * - No DOM mutation: text nodes are never split/wrapped, so token ranges
 *   stay valid and there is no layout thrash on the page.
 * - Persistent Highlight objects: the active word is swapped with
 *   clear()+add() (O(1)); spoken words are added incrementally, never
 *   rebuilt from scratch per interim.
 * - No layout reads in the hot path: getBoundingClientRect is only called
 *   inside a rAF-throttled auto-scroll check, and only when the active word
 *   is outside the viewport center band.
 *
 * Fallback (no Highlight API): active-word-only <mark> wrapping with
 * restore. Spoken dimming is skipped in fallback mode (documented degrade).
 */

import { rangeForToken, type DomToken } from './domExtractor';

export interface HighlighterColors {
  active: string;
  spoken: string;
}

const STYLE_ID = 'cadence-highlight-style';

export function injectHighlightStyles(colors: HighlighterColors): void {
  if (document.getElementById(STYLE_ID)) {
    const el = document.getElementById(STYLE_ID) as HTMLStyleElement;
    el.textContent = buildStyle(colors);
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = buildStyle(colors);
  document.documentElement.appendChild(style);
}

function buildStyle(colors: HighlighterColors): string {
  return [
    `::highlight(cadence-active) { background-color: ${colors.active}; color: #111827; border-radius: 3px; }`,
    `::highlight(cadence-spoken) { background-color: ${colors.spoken}; opacity: 0.55; border-radius: 3px; }`,
    `::highlight(cadence-next) { background-color: ${colors.active}; opacity: 0.28; border-radius: 3px; }`,
    `.cadence-fallback-active { background-color: ${colors.active} !important; color: #111827 !important; border-radius: 3px; }`,
    `.cadence-fallback-spoken { background-color: ${colors.spoken} !important; opacity: 0.55; border-radius: 3px; }`,
  ].join('\n');
}

function supportsHighlightApi(): boolean {
  try {
    return (
      typeof CSS !== 'undefined' &&
      typeof CSS.highlights !== 'undefined' &&
      typeof Highlight !== 'undefined'
    );
  } catch {
    return false;
  }
}

export class PageHighlighter {
  public readonly supported: boolean;
  private activeHighlight: Highlight | null = null;
  private spokenHighlight: Highlight | null = null;
  private nextHighlight: Highlight | null = null;
  private spokenAdded = new Set<number>();
  private fallbackMarks: HTMLElement[] = [];
  private scrollRaf: number | null = null;
  private pendingScrollRange: Range | null = null;
  private autoScrollEnabled = true;

  constructor() {
    this.supported = supportsHighlightApi();
    if (this.supported) {
      this.activeHighlight = new Highlight();
      this.spokenHighlight = new Highlight();
      this.nextHighlight = new Highlight();
      CSS.highlights.set('cadence-active', this.activeHighlight);
      CSS.highlights.set('cadence-spoken', this.spokenHighlight);
      CSS.highlights.set('cadence-next', this.nextHighlight);
    }
  }

  public setAutoScroll(enabled: boolean): void {
    this.autoScrollEnabled = enabled;
  }

  /** Swap the single active-word range. O(1). */
  public setActive(token: DomToken | null): void {
    if (this.supported && this.activeHighlight) {
      this.activeHighlight.clear();
      if (token) this.activeHighlight.add(rangeForToken(token));
      return;
    }
    this.setFallbackActive(token);
  }

  /** Faint preview of the next unread word (helps eye tracking). */
  public setNext(token: DomToken | null): void {
    if (!this.supported || !this.nextHighlight) return;
    this.nextHighlight.clear();
    if (token) this.nextHighlight.add(rangeForToken(token));
  }

  /**
   * Incrementally mark tokens [0..upToTokenIndex] as spoken.
   * Only newly-covered tokens get a Range (no rebuild). Call clearSpoken()
   * first on seek-backward / rescan.
   */
  public markSpokenUpTo(tokens: DomToken[], upToTokenIndex: number): void {
    if (upToTokenIndex < 0) return;
    if (this.supported && this.spokenHighlight) {
      const end = Math.min(upToTokenIndex, tokens.length - 1);
      for (let i = 0; i <= end; i++) {
        if (this.spokenAdded.has(i)) continue;
        this.spokenAdded.add(i);
        this.spokenHighlight.add(rangeForToken(tokens[i]));
      }
      return;
    }
    // Fallback: only dim a trailing window to avoid thousands of marks.
    this.setFallbackSpoken(tokens, upToTokenIndex);
  }

  public clearSpoken(): void {
    this.spokenAdded.clear();
    if (this.supported && this.spokenHighlight) this.spokenHighlight.clear();
    this.clearFallbackSpoken();
  }

  public clearAll(): void {
    this.clearSpoken();
    if (this.supported) {
      this.activeHighlight?.clear();
      this.nextHighlight?.clear();
    } else {
      this.restoreFallbackActive();
    }
    if (this.scrollRaf !== null) {
      cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = null;
    }
    this.pendingScrollRange = null;
  }

  /**
   * Keep the active word in the viewport center band. rAF-throttled,
   * instant scroll (behavior:auto) — smooth animation would add perceived
   * latency. No-op when already visible or auto-scroll is off.
   */
  public requestScrollToActive(token: DomToken | null): void {
    if (!this.autoScrollEnabled || !token) return;
    this.pendingScrollRange = rangeForToken(token);
    if (this.scrollRaf !== null) return;
    this.scrollRaf = requestAnimationFrame(() => {
      this.scrollRaf = null;
      const range = this.pendingScrollRange;
      this.pendingScrollRange = null;
      if (!range) return;
      try {
        const rect = range.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        const vh = window.innerHeight || document.documentElement.clientHeight;
        const centerY = rect.top + rect.height / 2;
        // Comfort band: 25%..75% of viewport height. Only scroll when outside.
        if (centerY > vh * 0.25 && centerY < vh * 0.75) return;
        const delta = centerY - vh * 0.42;
        window.scrollBy({ top: delta, behavior: 'auto' });
        // Also scroll a nested scrollable ancestor if the word is inside one.
        const el = range.startContainer.parentElement;
        const scroller = el ? findScrollableAncestor(el) : null;
        if (scroller && scroller !== document.documentElement) {
          const sRect = scroller.getBoundingClientRect();
          const sCenter = rect.top + rect.height / 2;
          if (sCenter < sRect.top + sRect.height * 0.2 || sCenter > sRect.top + sRect.height * 0.8) {
            scroller.scrollTop += sCenter - (sRect.top + sRect.height * 0.42);
          }
        }
      } catch {
        // Range detached (page mutated) — ignore.
      }
    });
  }

  // ── Fallback (<mark> wrapping, active word only + trailing spoken window) ──

  private setFallbackActive(token: DomToken | null): void {
    this.restoreFallbackActive();
    if (!token) return;
    try {
      const range = rangeForToken(token);
      const mark = document.createElement('mark');
      mark.className = 'cadence-fallback-active';
      range.surroundContents(mark);
      this.fallbackMarks.push(mark);
    } catch {
      // Range spans nodes or was detached — skip.
    }
  }

  private setFallbackSpoken(tokens: DomToken[], upTo: number): void {
    // Keep only the last 60 spoken tokens wrapped to bound DOM churn.
    const from = Math.max(0, upTo - 60);
    for (let i = from; i <= upTo && i < tokens.length; i++) {
      if (this.spokenAdded.has(i)) continue;
      this.spokenAdded.add(i);
      try {
        const range = rangeForToken(tokens[i]);
        const mark = document.createElement('mark');
        mark.className = 'cadence-fallback-spoken';
        range.surroundContents(mark);
        this.fallbackMarks.push(mark);
      } catch {
        // skip detached
      }
    }
  }

  private clearFallbackSpoken(): void {
    // Spoken marks are unwrapped on clearAll/restore; active restore handles
    // the active mark. For seek-backward we unwrap all fallback marks.
    for (const mark of this.fallbackMarks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
    }
    this.fallbackMarks = [];
  }

  private restoreFallbackActive(): void {
    // Unwrap only the active mark (spoken marks stay until clearSpoken).
    // Simplest correct approach: unwrap all fallback marks.
    this.clearFallbackSpoken();
  }
}

function findScrollableAncestor(el: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null = el;
  while (cur && cur !== document.body) {
    const style = getComputedStyle(cur);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      cur.scrollHeight > cur.clientHeight
    ) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}
