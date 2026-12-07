import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseAndValidateBackupJson } from './exportImportSchema';

describe('Export & Import Zod Backup Schema', () => {
  it('accepts valid LookEng v5 export JSON', () => {
    const valid = JSON.stringify({
      version: 5,
      exportedAt: '2026-12-07T10:00:00.000Z',
      vocabEntries: [
        {
          id: 'word:example',
          term: 'example',
          normalizedTerm: 'example',
          type: 'word',
          meaningVi: 'ví dụ',
          learningStatus: 'new',
          createdAt: 1000,
          updatedAt: 1000,
          nextReviewAt: 1000,
          reviewCount: 0,
          correctCount: 0,
          incorrectCount: 0,
          ease: 2.5,
          interval: 0,
          reps: 0,
          lapses: 0,
          sourceReferences: [],
        },
      ],
      history: [{ word: 'example', lang: 'en', searchedAt: 1000 }],
    });
    const parsed = parseAndValidateBackupJson(valid);
    assert.equal(parsed.version, 5);
    assert.equal(parsed.vocabEntries?.length, 1);
  });

  it('rejects invalid JSON or corrupted backup schema cleanly', () => {
    assert.throws(() => parseAndValidateBackupJson('{not json'), /JSON/);
    assert.throws(
      () => parseAndValidateBackupJson(JSON.stringify({ version: 99, vocabEntries: 'bad' })),
      /không hợp lệ/
    );
  });
});
