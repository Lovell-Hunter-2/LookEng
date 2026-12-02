import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStableEntryId,
  normalizeHeadword,
  normalizePartOfSpeech,
  sanitizeAndValidateMeaningVi,
  selectEnglishIpa,
} from './normalizeSkypedia';

test('normalizeHeadword folds case, apostrophes, and repeated whitespace', () => {
  assert.equal(normalizeHeadword('  Bring  Up '), 'bring up');
  assert.equal(normalizeHeadword('don’t'), "don't");
  assert.equal(normalizeHeadword('April'), 'april');
});

test('normalizePartOfSpeech standardizes mixed OVDP and modern POS tags', () => {
  assert.equal(normalizePartOfSpeech('N', 'book'), 'noun');
  assert.equal(normalizePartOfSpeech('noun', 'book'), 'noun');
  assert.equal(normalizePartOfSpeech('V', 'run'), 'verb');
  assert.equal(normalizePartOfSpeech('verb', 'run'), 'verb');
  assert.equal(normalizePartOfSpeech('A', 'fast'), 'adjective');
  assert.equal(normalizePartOfSpeech('adj', 'likely'), 'adjective');
  assert.equal(normalizePartOfSpeech('D', 'quickly'), 'adverb');
  assert.equal(normalizePartOfSpeech('adv', 'radially'), 'adverb');
  assert.equal(normalizePartOfSpeech('E', 'under'), 'preposition');
  assert.equal(normalizePartOfSpeech('C', 'while'), 'conjunction');
  assert.equal(normalizePartOfSpeech('P', 'who'), 'pronoun');
  assert.equal(normalizePartOfSpeech('O', 'hello'), 'interjection');
  assert.equal(normalizePartOfSpeech('M', 'six'), 'numeral');
  assert.equal(normalizePartOfSpeech('Z', 'pseudo-'), 'affix');
  assert.equal(normalizePartOfSpeech('name', 'Sunday'), 'proper_noun');
  assert.equal(normalizePartOfSpeech('S', 'tip of the iceberg'), 'idiom');
  assert.equal(normalizePartOfSpeech('S', 'start'), 'phrase');
  assert.equal(normalizePartOfSpeech(null, 'make up'), 'phrase');
  assert.equal(normalizePartOfSpeech(null, 'word'), null);
});

test('selectEnglishIpa excludes Vietnamese dialect/nonstandard tags and picks UK/untagged English IPA', () => {
  assert.equal(
    selectEnglishIpa([
      { ipa: '/pəː zo tɔn/', region: 'Hà-Nội' },
      { ipa: '/ˈprəʊtɒn/', region: 'BrE' },
      { ipa: '/ˈproʊtɑːn/', region: 'NAmE' },
    ]),
    '/ˈprəʊtɒn/'
  );
  assert.equal(selectEnglishIpa([{ ipa: '/', region: null }]), null);
  assert.equal(
    selectEnglishIpa([{ ipa: '/hɛn/', region: 'Saigon' }]),
    null
  );
});

test('sanitizeAndValidateMeaningVi rejects markup, cross-refs, self-echoes, and English-only leaks while keeping valid Vietnamese', () => {
  assert.deepEqual(sanitizeAndValidateMeaningVi(', (từ lóng) khử, đánh chết.', 'croak'), {
    valid: true,
    meaningVi: '(từ lóng) khử, đánh chết.',
  });
  assert.deepEqual(sanitizeAndValidateMeaningVi('Con hoang.', 'bastard'), {
    valid: true,
    meaningVi: 'Con hoang.',
  });

  assert.equal(
    sanitizeAndValidateMeaningVi('(cách dùng không được khuyên dùng của tham số |lang=)', 'px').valid,
    false
  );
  assert.equal(
    sanitizeAndValidateMeaningVi('%%ergotize%%ergotize.', 'ergotize').valid,
    false
  );
  assert.equal(
    sanitizeAndValidateMeaningVi('Xem baste', 'baster').valid,
    false
  );
  assert.equal(
    sanitizeAndValidateMeaningVi('(như) abyss.', 'abysm').valid,
    false
  );
  assert.equal(
    sanitizeAndValidateMeaningVi('In a different way.', 'differently').valid,
    false
  );
  assert.equal(
    sanitizeAndValidateMeaningVi('Wiktionary.', 'wiktionary').valid,
    false
  );
  assert.equal(
    sanitizeAndValidateMeaningVi(') on the jar', 'jar').valid,
    false
  );
});

test('buildStableEntryId generates deterministic collision-safe sense IDs', () => {
  assert.equal(buildStableEntryId('make up', 'verb', 1), 'skypedia-en-vi:make-up:verb:01');
  assert.equal(buildStableEntryId('hello', 'interjection', 2), 'skypedia-en-vi:hello:interjection:02');
});
