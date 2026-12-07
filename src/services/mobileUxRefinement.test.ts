import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  isValidClickableEnglishWord,
  tokenizeClickableEnglishText,
} from './clickableWordTokenizer';
import { computeMobileSearchViewportMetrics } from './mobileSearchViewport';

test('clickableWordTokenizer keeps valid English words and strips adjacent punctuation cleanly', () => {
  const text = 'To grow (faster), "don\'t" ignore well-known habits!';
  const segments = tokenizeClickableEnglishText(text);
  const words = segments.filter((s) => s.type === 'word');

  assert.deepEqual(
    words.map((w) => ({ value: w.value, normalized: w.normalized, punct: w.trailingPunct })),
    [
      { value: 'To', normalized: 'to', punct: '' },
      { value: 'grow', normalized: 'grow', punct: '' },
      { value: 'faster', normalized: 'faster', punct: '),' },
      { value: "don't", normalized: "don't", punct: '"' },
      { value: 'ignore', normalized: 'ignore', punct: '' },
      { value: 'well-known', normalized: 'well-known', punct: '' },
      { value: 'habits', normalized: 'habits', punct: '!' },
    ]
  );

  // Check exact character offsets remain faithful to original text
  for (const w of words) {
    assert.equal(text.slice(w.startOffset, w.startOffset + w.value.length), w.value);
  }
});

test('clickableWordTokenizer ignores Vietnamese diacritics, IPA, numbers, URLs, and abbreviations', () => {
  const mixed =
    '1. Tiếng Việt từ điển /ˈæp.əl/ (e.g., B1, V2, 1st, 2025) https://lookeng.app/test — English words and/or phrases.';
  const words = tokenizeClickableEnglishText(mixed)
    .filter((s) => s.type === 'word')
    .map((w) => w.normalized);

  assert.deepEqual(words, ['english', 'words', 'and', 'or', 'phrases']);

  assert.equal(isValidClickableEnglishWord('Tiếng'), false);
  assert.equal(isValidClickableEnglishWord('Việt'), false);
  assert.equal(isValidClickableEnglishWord('từ'), false);
  assert.equal(isValidClickableEnglishWord('1st'), false);
  assert.equal(isValidClickableEnglishWord('B1'), false);
  assert.equal(isValidClickableEnglishWord('a'), true);
  assert.equal(isValidClickableEnglishWord('I'), true);
  assert.equal(isValidClickableEnglishWord('x'), false);
});

test('computeMobileSearchViewportMetrics skips scroll adjustments on desktop and unfocused mobile', () => {
  const desktop = computeMobileSearchViewportMetrics({
    viewportWidth: 1440,
    visualViewportHeight: 900,
    visualViewportOffsetTop: 0,
    layoutInnerHeight: 900,
    baselineHeight: 900,
    searchTop: 310,
    searchHeight: 56,
    headerBottom: 56,
    isFocused: true,
  });
  assert.equal(desktop.isMobile, false);
  assert.equal(desktop.isKeyboardOpen, false);
  assert.equal(desktop.scrollDeltaY, 0);
  assert.equal(desktop.bottomReservePx, 0);

  const unfocusedMobile = computeMobileSearchViewportMetrics({
    viewportWidth: 390,
    visualViewportHeight: 844,
    visualViewportOffsetTop: 0,
    layoutInnerHeight: 844,
    baselineHeight: 844,
    searchTop: 310,
    searchHeight: 56,
    headerBottom: 56,
    isFocused: false,
  });
  assert.equal(unfocusedMobile.isMobile, true);
  assert.equal(unfocusedMobile.scrollDeltaY, 0);
  assert.equal(unfocusedMobile.bottomReservePx, 0);
});

test('computeMobileSearchViewportMetrics aligns search bar and clamps suggestion height when mobile keyboard opens', () => {
  const openKeyboard = computeMobileSearchViewportMetrics({
    viewportWidth: 360,
    visualViewportHeight: 380,
    visualViewportOffsetTop: 10,
    layoutInnerHeight: 800,
    baselineHeight: 800,
    searchTop: 290,
    searchHeight: 56,
    headerBottom: 56,
    isFocused: true,
  });

  assert.equal(openKeyboard.isMobile, true);
  assert.equal(openKeyboard.isKeyboardOpen, true);
  assert.equal(openKeyboard.keyboardHeightEstimate, 420);
  assert.equal(openKeyboard.targetSearchTop, 64);
  // visualSearchTop = 290 - 10 = 280; delta = 280 - 64 = 216
  assert.equal(openKeyboard.scrollDeltaY, 216);
  // available = 380 - 64 - 56 - 20 = 240
  assert.equal(openKeyboard.suggestionMaxHeight, 240);
  assert.ok(openKeyboard.bottomReservePx >= 220);

  // Within 12px deadband -> no extra scroll triggered (prevents scroll-resize loops)
  const settled = computeMobileSearchViewportMetrics({
    viewportWidth: 360,
    visualViewportHeight: 380,
    visualViewportOffsetTop: 0,
    layoutInnerHeight: 800,
    baselineHeight: 800,
    searchTop: 68,
    searchHeight: 56,
    headerBottom: 56,
    isFocused: true,
  });
  assert.equal(settled.scrollDeltaY, 0);
});

test('DictionaryResult reuses ClickableEnglishText + StoryWordPopover with full lookup action', () => {
  const dictSrc = fs.readFileSync(path.resolve('src/components/DictionaryResult.tsx'), 'utf8');
  const popoverSrc = fs.readFileSync(path.resolve('src/components/StoryWordPopover.tsx'), 'utf8');

  assert.equal(dictSrc.includes('ClickableEnglishText'), true);
  assert.equal(dictSrc.includes('StoryWordPopover'), true);
  assert.equal(dictSrc.includes('onOpenFullLookup'), true);
  assert.equal(popoverSrc.includes('popover-full-lookup-btn'), true);
  assert.equal(popoverSrc.includes('Mở tra từ đầy đủ'), true);
});
