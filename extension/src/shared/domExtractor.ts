/**
 * DOM text extractor: walks visible text nodes once and produces display
 * tokens 1:1 with VoiceAligner's tokenizer output.
 *
 * Latency notes:
 * - Runs ONCE per scan (not per interim). Token -> (node, start, end) map is
 *   cached; highlighting reuses it without re-walking the DOM.
 * - Uses the SAME token regex as src/core/tokenizer.ts so aligner token
 *   indices line up exactly with extractor token indices.
 * - Skips script/style/noscript/template, hidden nodes, and our own HUD
 *   (shadow DOM is not traversed by TreeWalker by default).
 */

export interface DomToken {
  /** Display token text (raw, with punctuation) */
  raw: string;
  /** Text node containing this token */
  node: Text;
  /** Start offset within node.data */
  start: number;
  /** End offset within node.data (exclusive) */
  end: number;
}

export interface ExtractedPage {
  tokens: DomToken[];
  /** Script text fed to VoiceAligner (tokens joined with single spaces) */
  rawScript: string;
}

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'CANVAS',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'HEAD',
  'TITLE',
  'META',
  'LINK',
]);

/** Same shape as tokenizer.ts: bracketed chunk OR non-whitespace run. */
const TOKEN_RE = /(\[[^\]\n]{1,80}\]|\S+)/g;

function isVisibleTextNode(node: Text): boolean {
  const parent = node.parentElement;
  if (!parent) return false;
  if (SKIP_TAGS.has(parent.tagName)) return false;
  // Skip nodes inside our injected style or HUD host (defensive; HUD is shadow DOM)
  if (parent.closest('[data-cadence-hud]')) return false;
  // Hidden via CSS: check computed style only at scan time (not hot path).
  // offsetParent is null for display:none / position:fixed ancestors in some
  // browsers, so combine with visibility check. Keep it cheap: walk up once.
  let el: HTMLElement | null = parent;
  while (el && el !== document.body) {
    if (SKIP_TAGS.has(el.tagName)) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (style.opacity === '0') return false;
    el = el.parentElement;
  }
  return true;
}

export function extractPageText(root: HTMLElement = document.body): ExtractedPage {
  const tokens: DomToken[] = [];
  if (!root) return { tokens, rawScript: '' };

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      if (!(node instanceof Text)) return NodeFilter.FILTER_REJECT;
      if (!node.data || !node.data.trim()) return NodeFilter.FILTER_REJECT;
      if (!isVisibleTextNode(node)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let current: Node | null;
  while ((current = walker.nextNode()) !== null) {
    const textNode = current as Text;
    const data = textNode.data;
    TOKEN_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TOKEN_RE.exec(data)) !== null) {
      const raw = m[1];
      tokens.push({
        raw,
        node: textNode,
        start: m.index,
        end: m.index + raw.length,
      });
    }
  }

  // Join with single spaces so VoiceAligner tokenizes identically.
  // Block boundaries collapse to spaces — aligner only cares about word order.
  const rawScript = tokens.map((t) => t.raw).join(' ');
  return { tokens, rawScript };
}

/** Create a fresh Range for a token (one alloc per highlight update — negligible). */
export function rangeForToken(token: DomToken): Range {
  const range = document.createRange();
  range.setStart(token.node, token.start);
  range.setEnd(token.node, token.end);
  return range;
}

/**
 * Map a click (text node + offset) to the nearest token index via binary
 * search over the cached token map. O(log n), no DOM walk.
 */
export function tokenIndexAtOffset(
  tokens: DomToken[],
  node: Text,
  offset: number,
): number {
  // Tokens are in document order; find last token whose node is `node`
  // and whose start <= offset. Linear scan from a cached hint is faster in
  // practice for small pages, but binary search keeps large pages O(log n).
  let lo = 0;
  let hi = tokens.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = tokens[mid];
    if (t.node === node) {
      if (t.start <= offset && offset <= t.end) return mid;
      if (t.start > offset) {
        hi = mid - 1;
      } else {
        best = mid;
        lo = mid + 1;
      }
    } else {
      // Different node: compare document position via compareDocumentPosition
      // (only on click, not hot path — cost is fine).
      const pos = node.compareDocumentPosition(t.node);
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) {
        // t.node precedes click node -> search right
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
  }
  return best;
}
