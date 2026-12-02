import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  normalizeKoreaderEntry,
  parseDictzipIndex,
  parseIdx,
  parseIfo,
  parseKoreaderHtmlBody,
  parseSyn,
  readDictzipSlice,
} from './normalizeKoreader';

function buildIdxBuffer(items: Array<{ word: string; offset: number; size: number }>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const enc = new TextEncoder();
  for (const item of items) {
    const wb = enc.encode(item.word);
    const rec = new Uint8Array(wb.length + 9);
    rec.set(wb, 0);
    rec[wb.length] = 0;
    const view = new DataView(rec.buffer);
    view.setUint32(wb.length + 1, item.offset, false);
    view.setUint32(wb.length + 5, item.size, false);
    chunks.push(rec);
  }
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function buildSynBuffer(items: Array<{ form: string; idxIndex: number }>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const enc = new TextEncoder();
  for (const item of items) {
    const fb = enc.encode(item.form);
    const rec = new Uint8Array(fb.length + 5);
    rec.set(fb, 0);
    rec[fb.length] = 0;
    const view = new DataView(rec.buffer);
    view.setUint32(fb.length + 1, item.idxIndex, false);
    chunks.push(rec);
  }
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function buildMockDictzip(chunks: Uint8Array[], chunkLength: number): Uint8Array {
  const compressed = chunks.map((c) => new Uint8Array(deflateRawSync(c)));
  // RA subfield: version=1 (2B), chunkLength (2B), chunkCount (2B), sizes (2B * N)
  const raLen = 6 + compressed.length * 2;
  const xlen = 4 + raLen;
  const header = new Uint8Array(12 + xlen);
  const hv = new DataView(header.buffer);
  header[0] = 0x1f;
  header[1] = 0x8b;
  header[2] = 0x08;
  header[3] = 0x04; // FEXTRA
  hv.setUint16(10, xlen, true);
  header[12] = 0x52; // 'R'
  header[13] = 0x41; // 'A'
  hv.setUint16(14, raLen, true);
  hv.setUint16(16, 1, true);
  hv.setUint16(18, chunkLength, true);
  hv.setUint16(20, compressed.length, true);
  compressed.forEach((c, idx) => {
    hv.setUint16(22 + idx * 2, c.length, true);
  });

  const bodyLen = compressed.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(header.length + bodyLen);
  out.set(header, 0);
  let pos = header.length;
  for (const c of compressed) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

test('parseIfo parses metadata and validates magic header', () => {
  const ifo = parseIfo(
    "StarDict's dict ifo file\nversion=2.4.2\nbookname=en-vi\nwordcount=2\nsynwordcount=3\nidxfilesize=25\nsametypesequence=h\n"
  );
  assert.equal(ifo.bookname, 'en-vi');
  assert.equal(ifo.wordcount, '2');
  assert.equal(ifo.synwordcount, '3');
  assert.equal(ifo.sametypesequence, 'h');
  assert.throws(() => parseIfo('bad header\nversion=2.4.2\n'));
});

test('parseIdx, parseSyn, and Dictzip random-access extraction read exact offsets and inflections', () => {
  const def0 = '<div><i>noun</i> <span style="color:#666666">1.</span> <b>chó</b> <span style="color:#666666">&mdash; domestic canine</span></div>';
  const def1 = '<div><i>verb</i> <span style="color:#666666">1.</span> <b>dừng</b> <span style="color:#666666">&mdash; cease moving</span></div>';
  const enc = new TextEncoder();
  const b0 = enc.encode(def0);
  const b1 = enc.encode(def1);

  const idxBuf = buildIdxBuffer([
    { word: 'dog', offset: 0, size: b0.length },
    { word: 'stop', offset: b0.length, size: b1.length },
  ]);
  const parsedIdx = parseIdx(idxBuf);
  assert.equal(parsedIdx.length, 2);
  assert.equal(parsedIdx[0].word, 'dog');
  assert.equal(parsedIdx[1].offset, b0.length);
  assert.equal(parsedIdx[1].size, b1.length);

  const synBuf = buildSynBuffer([
    { form: 'dogs', idxIndex: 0 },
    { form: 'stopped', idxIndex: 1 },
    { form: 'broken', idxIndex: 99 },
  ]);
  const { synonyms, dangling } = parseSyn(synBuf, parsedIdx.length);
  assert.equal(synonyms.length, 2);
  assert.equal(dangling.length, 1);
  assert.equal(dangling[0].form, 'broken');

  // Split across 2 dictzip chunks of length 64 so def1 spans chunks
  const joined = new Uint8Array(b0.length + b1.length);
  joined.set(b0, 0);
  joined.set(b1, b0.length);
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < joined.length; i += 64) {
    chunks.push(joined.subarray(i, i + 64));
  }
  const dzBlob = buildMockDictzip(chunks, 64);
  const dzIndex = parseDictzipIndex(dzBlob);
  const dec = new TextDecoder('utf-8');
  assert.equal(
    dec.decode(readDictzipSlice(dzBlob, dzIndex, parsedIdx[0].offset, parsedIdx[0].size)),
    def0
  );
  assert.equal(
    dec.decode(readDictzipSlice(dzBlob, dzIndex, parsedIdx[1].offset, parsedIdx[1].size)),
    def1
  );
});

test('parseKoreaderHtmlBody extracts IPA, POS, multiple senses, labels, and English glosses', () => {
  const html =
    '<div style="color:#666666">/rʌn/</div>' +
    '<div><i>verb</i> ' +
    '<span style="color:#666666">1.</span> <b>chạy</b> <span style="color:#666666">&mdash; move fast by using one&#39;s feet</span><br/>' +
    '<span style="color:#666666">2.</span> <i style="color:#666666">(transitive)</i> <b>điều hành, quản lý</b> <span style="color:#666666">&mdash; manage or operate</span>' +
    '</div>' +
    '<div><i>noun</i> <span style="color:#666666">1.</span> <b>cuộc chạy</b></div>';

  const parsed = parseKoreaderHtmlBody(html);
  assert.equal(parsed.ipa, '/rʌn/');
  assert.equal(parsed.senses.length, 3);
  assert.equal(parsed.senses[0].partOfSpeech, 'verb');
  assert.equal(parsed.senses[0].meaningVi, 'chạy');
  assert.equal(parsed.senses[0].definitionEn, "move fast by using one's feet");
  assert.equal(parsed.senses[1].labels, 'transitive');
  assert.equal(parsed.senses[1].meaningVi, 'điều hành, quản lý');
  assert.equal(parsed.senses[2].partOfSpeech, 'noun');
  assert.equal(parsed.senses[2].definitionEn, null);
});

test('normalizeKoreaderEntry preserves inflections, handles duplicates, and rejects gloss-only senses', () => {
  const html =
    '<div style="color:#666666">/ɡuːs/</div>' +
    '<div><i>noun</i> ' +
    '<span style="color:#666666">1.</span> <b>con ngỗng</b> <span style="color:#666666">&mdash; web-footed swimming bird</span><br/>' +
    '<span style="color:#666666">2.</span> <b>con ngỗng</b> <span style="color:#666666">&mdash; web-footed swimming bird</span><br/>' +
    '<span style="color:#666666">3.</span> <span>a foolish person</span>' +
    '</div>';

  const result = normalizeKoreaderEntry({
    headword: 'Goose',
    htmlBody: html,
    variants: ['geese', 'Geese', 'goose', '  '],
    license: 'CC BY-SA 4.0',
  });

  assert.equal(result.senses.length, 1);
  assert.equal(result.duplicatesRemoved, 1);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].reason, 'missing_vi_meaning');

  const entry = result.senses[0];
  assert.equal(entry.id, 'koreader-en-vi:goose:noun:01');
  assert.equal(entry.headword, 'Goose');
  assert.equal(entry.normalizedHeadword, 'goose');
  assert.equal(entry.partOfSpeech, 'noun');
  assert.equal(entry.meaningVi, 'con ngỗng');
  assert.equal(entry.definitionEn, 'web-footed swimming bird');
  assert.equal(entry.exampleEn, null);
  assert.equal(entry.exampleVi, null);
  assert.equal(entry.ipa, '/ɡuːs/');
  assert.deepEqual(entry.variants, ['geese']);
  assert.deepEqual(entry.source, {
    repository: 'koreader-dicts',
    license: 'CC BY-SA 4.0',
  });
});

test('parseKoreaderHtmlBody handles dotted POS labels, dual IPA strings, and unclosed IPA cleanly', () => {
  const dualIpaHtml =
    '<div style="color:#666666">/ˈæn.θəm/ [ˈæn̪.θəm]</div>' +
    '<div><i>n.</i> <span style="color:#666666">1.</span> <i style="color:#666666">(archaic)</i> <b>quốc ca</b> <span style="color:#666666">&mdash; Antiphon.</span></div>';
  const anthem = normalizeKoreaderEntry({
    headword: 'anthem',
    htmlBody: dualIpaHtml,
    variants: ['anthems'],
    license: 'CC BY-SA 4.0',
  });
  assert.equal(anthem.senses.length, 1);
  assert.equal(anthem.rejected.length, 0);
  assert.equal(anthem.ipa, '/ˈæn.θəm/');
  assert.equal(anthem.senses[0].partOfSpeech, 'noun');
  assert.equal(anthem.senses[0].meaningVi, 'quốc ca');

  const unclosedIpaHtml =
    '<div style="color:#666666">/ˌklɛp.təˈmeɪ.ni.ə</div>' +
    '<div><i>prop. n.</i> <span style="color:#666666">1.</span> <b>trộm cắp cưỡng bức</b></div>';
  const klepto = parseKoreaderHtmlBody(unclosedIpaHtml);
  assert.equal(klepto.ipa, null);
  assert.equal(klepto.invalidIpaDropped, true);
  assert.equal(klepto.senses.length, 1);
  assert.equal(klepto.senses[0].partOfSpeech, 'proper_noun');
  assert.equal(klepto.senses[0].meaningVi, 'trộm cắp cưỡng bức');
});
