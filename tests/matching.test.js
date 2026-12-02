import { describe, expect, it } from 'vitest';
import { evaluatePair } from '../worker/index.js';

function report(overrides = {}) {
  return {
    item_name: 'Black wireless earbud',
    description: 'One black earbud from a pair',
    location: 'North library tables',
    analysis_provider: 'gemini',
    analysis_summary: 'Small black wireless audio earbud with silicone tip',
    analysis_attributes: 'black plastic earbud silicone tip audio device',
    ...overrides,
  };
}

describe('possible-match scoring', () => {
  it('uses Gemini-derived image details with text and location context', () => {
    const lost = report();
    const found = report({
      item_name: 'Wireless earbud',
      description: 'Black earbud with a silicone tip',
      location: 'North library',
      analysis_summary: 'Black wireless audio earbud with rubber silicone tip',
      analysis_attributes: 'black earbud silicone rubber audio device',
    });
    const match = evaluatePair(lost, found);
    expect(match?.provider).toBe('gemini');
    expect(match?.score).toBeGreaterThan(32);
  });

  it('rejects unrelated objects even when the reports are from the same area', () => {
    const lost = report();
    const found = report({
      item_name: 'Blue umbrella', description: 'Foldable umbrella with wooden handle',
      analysis_summary: 'Blue nylon umbrella with curved wooden handle',
      analysis_attributes: 'blue umbrella nylon canopy wood handle rain',
    });
    expect(evaluatePair(lost, found)).toBeNull();
  });

  it('labels a text-only possible match as basic when Gemini is unavailable', () => {
    const lost = report({ analysis_provider: 'basic', analysis_summary: '', analysis_attributes: '' });
    const found = report({ analysis_provider: 'basic', analysis_summary: '', analysis_attributes: '' });
    expect(evaluatePair(lost, found)?.provider).toBe('basic');
  });

  it('does not create a basic match for unrelated text', () => {
    const lost = report({ analysis_provider: 'basic', analysis_summary: '', analysis_attributes: '' });
    const found = report({ item_name: 'Silver keys', description: 'Key ring with two keys', analysis_provider: 'basic', analysis_summary: '', analysis_attributes: '' });
    expect(evaluatePair(lost, found)).toBeNull();
  });
});
