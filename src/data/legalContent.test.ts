import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGAL_METADATA,
  PRIVACY_POLICY_CONTENT,
  TERMS_OF_SERVICE_CONTENT,
} from './legalContent';

test('Privacy Policy covers Google API Limited Use, 7-day retention, and deletion in VI & EN', () => {
  for (const lang of ['vi', 'en'] as const) {
    const doc = PRIVACY_POLICY_CONTENT[lang];
    const joined = [
      doc.title,
      doc.subtitle,
      ...doc.summaryPoints,
      ...doc.sections.flatMap((s) => [s.heading, ...s.paragraphs, ...(s.bullets || [])]),
    ].join('\n');

    assert.ok(joined.includes(LEGAL_METADATA.contactEmail), `Missing contact email in ${lang}`);
    assert.ok(joined.includes('Google API Services User Data Policy'), `Missing Google API disclosure in ${lang}`);
    assert.ok(joined.includes('Limited Use'), `Missing Limited Use clause in ${lang}`);
    assert.ok(joined.includes('7 '), `Missing 7-day retention disclosure in ${lang}`);
    assert.ok(joined.includes('JSON'), `Missing JSON export disclosure in ${lang}`);
  }
});

test('Terms of Service covers service scope, acceptable use, licenses, and disclaimers in VI & EN', () => {
  for (const lang of ['vi', 'en'] as const) {
    const doc = TERMS_OF_SERVICE_CONTENT[lang];
    const joined = [
      doc.title,
      doc.subtitle,
      ...doc.summaryPoints,
      ...doc.sections.flatMap((s) => [s.heading, ...s.paragraphs, ...(s.bullets || [])]),
    ].join('\n');

    assert.ok(joined.includes(LEGAL_METADATA.contactEmail), `Missing contact email in ${lang}`);
    assert.ok(joined.includes('CC BY 4.0'), `Missing open license attribution in ${lang}`);
    assert.ok(joined.includes('AI'), `Missing AI disclaimer in ${lang}`);
    assert.ok(doc.sections.length >= 6, `Expected at least 6 sections in ${lang}`);
  }
});
