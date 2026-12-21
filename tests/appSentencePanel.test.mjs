import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTsx } from './helpers/loadTsx.mjs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { submitsSentence } from '../components/sentenceSubmitKey.ts';

const { default: App } = await loadTsx('App.tsx');
// App reads only the query string while it renders.
const render = () => {
  globalThis.window = { location: { search: '' } };
  try { return renderToStaticMarkup(React.createElement(App)); }
  finally { delete globalThis.window; }
};

const shown = render();

test('the first screen is the sentence bar, reachable, with no view tabs or bar controls', () => {
  assert.match(shown, /aria-label="Sentence to analyze"/);
  assert.match(shown.match(/<textarea\b[^>]*>.*?<\/textarea>/s)?.[0] ?? '',
    /placeholder="The farmer ate the pig\."[^>]*><\/textarea>/, 'the example belongs in the empty field');
  assert.match(shown, /aria-label="Analyze sentence"/);
  assert.doesNotMatch(shown, /\binert/, 'nothing on the first screen is out of the focus order');
  assert.doesNotMatch(shown, /Canopy|Derivation Replay|Labeled Bracketing/);
});

test('icon and toggle controls expose their visible names and states to assistive technology', () => {
  const button = text => new RegExp(`<button[^>]*>(?:(?!</button>).)*${text.replace(/[()]/g, '\\$&')}(?:(?!</button>).)*</button>`, 's').exec(shown)?.[0] ?? '';
  assert.match(button('Constituent Glyphing'), /aria-pressed="false"/);
  assert.match(shown, /<button[^>]*title="Parse a new sentence"[^>]*aria-label="Babel, parse a new sentence"/,
    'the logo is the way back to the sentence box, named for what it does');
  for (const kept of ['Minimalist Program', 'Save to Tree Bank', 'Tree Bank (0)', 'Fullscreen']) {
    assert.ok(button(kept), `the internal app keeps "${kept}"`);
  }
});

const key = (overrides = {}) => ({ key: 'Enter', shiftKey: false, keyCode: 13, nativeEvent: { isComposing: false }, ...overrides });

test('Enter submits the sentence and Shift+Enter or other keys keep editing', () => {
  assert.equal(submitsSentence(key()), true);
  assert.equal(submitsSentence(key({ shiftKey: true })), false);
  assert.equal(submitsSentence(key({ key: 'a', keyCode: 65 })), false);
});

test('Enter confirming an input-method candidate does not submit', () => {
  assert.equal(submitsSentence(key({ nativeEvent: { isComposing: true } })), false, 'composing Enter');
  assert.equal(submitsSentence(key({ keyCode: 229 })), false, 'Safari confirms after compositionend with keyCode 229');
});
