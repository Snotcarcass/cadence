import { describe, expect, it } from 'vitest';
import { VoiceAligner } from '../../../src/core/aligner';
import { extractPageText } from './domExtractor';

describe('domExtractor <-> VoiceAligner token alignment', () => {
  it('produces 1:1 token indices with the aligner tokenizer', () => {
    document.body.innerHTML =
      '<p>Hello <b>brave</b> new world! Don\'t wait 25% longer.</p><p>[see appendix] Real-time systems ship.</p>';
    const extracted = extractPageText(document.body);
    const aligner = new VoiceAligner(extracted.rawScript, {
      ignoreStageDirections: false,
    });
    const alignerTokens = aligner.getScript().tokens;
    expect(alignerTokens.length).toBe(extracted.tokens.length);
    for (let i = 0; i < extracted.tokens.length; i++) {
      expect(alignerTokens[i].raw).toBe(extracted.tokens[i].raw);
    }
  });

  it('tracks spoken words to the correct DOM tokens', () => {
    document.body.innerHTML = '<p>Welcome everyone. We build the future.</p>';
    const extracted = extractPageText(document.body);
    const aligner = new VoiceAligner(extracted.rawScript, {
      ignoreStageDirections: false,
    });
    const r = aligner.processTranscript({
      utteranceId: 1,
      isFinal: false,
      text: 'welcome everyone',
    });
    expect(r.moved).toBe(true);
    expect(extracted.tokens[r.tokenIndex].raw).toBe('everyone.');
  });

  it('skips script/style and hidden nodes', () => {
    document.body.innerHTML =
      '<p>Visible words here.</p><script>var hidden = 1;</script><style>.x{}</style><p style="display:none">Hidden words.</p>';
    const extracted = extractPageText(document.body);
    const raws = extracted.tokens.map((t) => t.raw);
    expect(raws).toContain('Visible');
    expect(raws).not.toContain('hidden');
    expect(raws).not.toContain('Hidden');
  });
});
