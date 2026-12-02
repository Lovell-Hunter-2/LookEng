import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeThichHocEntry,
  normalizeThichHocPos,
  normalizeThichHocVariants,
  resolveAlignedDefinitionEn,
  validateThichHocIpa,
} from './normalizeThichHoc';

test('normalizeThichHocPos maps compact thichhoc POS codes accurately', () => {
  assert.equal(normalizeThichHocPos('n'), 'noun');
  assert.equal(normalizeThichHocPos('v'), 'verb');
  assert.equal(normalizeThichHocPos('adj'), 'adjective');
  assert.equal(normalizeThichHocPos('adv'), 'adverb');
  assert.equal(normalizeThichHocPos(''), null);
});

test('validateThichHocIpa rejects unclosed or empty IPA without fabricating', () => {
  assert.deepEqual(validateThichHocIpa('/ɪɡˈzæmpəl/'), {
    ipa: '/ɪɡˈzæmpəl/',
    wasInvalid: false,
  });
  assert.deepEqual(validateThichHocIpa('/ˌklɛp.təˈmeɪ.ni.ə'), {
    ipa: null,
    wasInvalid: true,
  });
  assert.deepEqual(validateThichHocIpa(null), { ipa: null, wasInvalid: false });
});

test('normalizeThichHocVariants preserves inflections and removes duplicates/headword', () => {
  assert.deepEqual(
    normalizeThichHocVariants(['ran', 'running', 'runs', 'RUN', 'run'], 'run'),
    ['ran', 'running', 'runs']
  );
  assert.deepEqual(normalizeThichHocVariants(['geese'], 'goose'), ['geese']);
});

test('resolveAlignedDefinitionEn aligns gloss_en, senses_en, single gloss, and avoids false pairing', () => {
  assert.equal(
    resolveAlignedDefinitionEn(2, 1, ['gloss 1', 'gloss 2'], undefined),
    'gloss 2'
  );
  assert.equal(
    resolveAlignedDefinitionEn(2, 1, ['g1', 'g2', 'g3'], ['short 1', 'short 2']),
    'short 2'
  );
  assert.equal(
    resolveAlignedDefinitionEn(2, 1, ['single gloss'], undefined),
    'single gloss'
  );
  assert.equal(
    resolveAlignedDefinitionEn(4, 2, ['g1', 'g2', 'g3'], undefined),
    null
  );
});

test('normalizeThichHocEntry preserves distinct KB/kB senses, drops malformed IPA, and deduplicates exact duplicates', () => {
  const kbResult = normalizeThichHocEntry({
    id: 'en:kb:n',
    headword: 'kb',
    pos: 'n',
    inflections: ['kbs'],
    gloss_en: [
      'a unit of information equal to 1000 bits',
      'a unit of information equal to 1000 bytes',
      'a unit of information equal to 1024 bytes',
    ],
    senses_vi: ['kilobyte (KB)', 'kilobit (Kb)', 'kilobyte (kB)'],
    senses_en: [
      'unit of information = 1024 bytes',
      'unit of information = 1000 bits',
      'unit of information = 1000 bytes',
    ],
  });
  assert.equal(kbResult.senses.length, 3);
  assert.equal(kbResult.senses[0].id, 'en:kb:n:01');
  assert.equal(kbResult.senses[0].meaningVi, 'kilobyte (KB)');
  assert.equal(kbResult.senses[2].meaningVi, 'kilobyte (kB)');
  assert.deepEqual(kbResult.senses[0].variants, ['kbs']);

  const klepto = normalizeThichHocEntry({
    id: 'en:kleptomania:n',
    headword: 'kleptomania',
    pos: 'n',
    pron: '/ˌklɛp.təˈmeɪ.ni.ə',
    gloss_en: ['an irresistible impulse to steal'],
    senses_vi: ['trộm cắp cưỡng bức'],
  });
  assert.equal(klepto.invalidIpaDropped, true);
  assert.equal(klepto.senses[0].ipa, null);
  assert.equal(klepto.senses[0].id, 'en:kleptomania:n');

  const dup = normalizeThichHocEntry({
    id: 'en:test:n',
    headword: 'test',
    pos: 'n',
    gloss_en: ['trial', 'trial'],
    senses_vi: ['thử nghiệm', 'thử nghiệm'],
  });
  assert.equal(dup.senses.length, 1);
  assert.equal(dup.duplicatesRemoved, 1);

  const badMarkup = normalizeThichHocEntry({
    id: 'en:bad:n',
    headword: 'bad',
    pos: 'n',
    senses_vi: ['<b>lỗi</b>', '   '],
  });
  assert.equal(badMarkup.senses.length, 0);
  assert.equal(badMarkup.rejected.length, 2);
});
