import { fetchWithTimeout } from './http.js';

const WIKT_POS_MAP = {
  noun: 'Danh từ',
  'prop-noun': 'Danh từ riêng',
  verb: 'Động từ',
  'tr-verb': 'Ngoại động từ',
  'intr-verb': 'Nội động từ',
  'aux-verb': 'Trợ động từ',
  adj: 'Tính từ',
  adv: 'Trạng từ',
  prep: 'Giới từ',
  conj: 'Liên từ',
  pronoun: 'Đại từ',
  interj: 'Thán từ',
  det: 'Hạn định từ',
  art: 'Mạo từ',
  num: 'Số từ',
  abbr: 'Từ viết tắt',
  phrase: 'Cụm từ',
  idiom: 'Thành ngữ',
  affix: 'Phụ tố',
  prefix: 'Tiền tố',
  suffix: 'Hậu tố',
};

const NON_POS_SUBSECTIONS = new Set([
  'pron',
  'etymology',
  'syn',
  'ant',
  'drv',
  'expr',
  'forms',
  'ref',
  'see',
  'rel',
  'usage',
  'note',
  'trans',
  'homophones',
  'anagrams',
]);

function cleanWikiMarkup(line) {
  let text = line
    .replace(/^\s*#[:*]?\s*/, '')
    // Convert [[target|label]] -> label, [[target]] -> target
    .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    // Keep readable label in {{term|...}} when useful, strip other {{...}} templates
    .replace(/\{\{term\|([^|}]+)[^}]*\}\}/gi, '($1)')
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\{\{[^{}]*\}\}/g, '')
    // Remove bold/italic wiki quotes
    .replace(/'''?/g, '')
    // Remove HTML tags
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Clean stray punctuation left after template removal
  text = text.replace(/^[,;:\-–\s]+/, '').trim();
  return text;
}

export function parseWiktionaryWikitext(wikitext) {
  if (!wikitext || typeof wikitext !== 'string') return [];

  const lines = wikitext.split('\n');
  let inEnglishSection = false;
  let currentPos = '';
  const senses = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();

    // Detect vi.wiktionary template headers: {{-eng-}}, {{-noun-}}, {{-fra-}}, etc.
    const tmplHeader = line.match(/^\{\{-([a-z0-9-]+)-\}\}$/i);
    if (tmplHeader) {
      const tag = tmplHeader[1].toLowerCase();
      if (tag === 'eng' || tag === 'en') {
        inEnglishSection = true;
        currentPos = '';
        continue;
      }
      if (WIKT_POS_MAP[tag]) {
        if (inEnglishSection) {
          currentPos = WIKT_POS_MAP[tag];
        }
        continue;
      }
      if (NON_POS_SUBSECTIONS.has(tag)) {
        if (inEnglishSection && tag === 'expr') {
          // Stop appending into previous POS definitions during expression lists
          currentPos = currentPos;
        }
        continue;
      }
      // Another 3-letter language template such as {{-fra-}}, {{-vie-}}, {{-jpn-}}
      if (/^[a-z]{2,3}$/.test(tag) && inEnglishSection) {
        break;
      }
      continue;
    }

    // Detect level 2 language headers: == Tiếng Anh == or == English ==
    const l2Match = line.match(/^==\s*([^=]+?)\s*==$/);
    if (l2Match) {
      const heading = l2Match[1].toLowerCase();
      if (heading.includes('tiếng anh') || heading.includes('english')) {
        inEnglishSection = true;
        currentPos = '';
        continue;
      } else if (inEnglishSection) {
        // Exited the English section into another language
        break;
      }
    }

    if (!inEnglishSection) continue;

    // Track level 3 or 4 part-of-speech headers: === Danh từ ===
    const l3Match = line.match(/^={3,4}\s*([^=]+?)\s*={3,4}$/);
    if (l3Match) {
      const posHeading = l3Match[1]
        .replace(/\{\{[^{}]*\}\}/g, '')
        .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2')
        .replace(/\[\[([^\]]+)\]\]/g, '$1')
        .trim();
      const lowerPos = posHeading.toLowerCase();
      if (
        lowerPos.includes('phát âm') ||
        lowerPos.includes('tham khảo') ||
        lowerPos.includes('liên kết') ||
        lowerPos.includes('xem thêm') ||
        lowerPos.includes('từ nguyên') ||
        lowerPos.includes('đồng nghĩa') ||
        lowerPos.includes('trái nghĩa')
      ) {
        continue;
      }
      currentPos = posHeading;
      continue;
    }

    // Keep lines starting with "#" but not "#:" or "#*"
    if (line.startsWith('#') && !line.startsWith('#:') && !line.startsWith('#*')) {
      const cleaned = cleanWikiMarkup(line);
      if (cleaned && cleaned.length > 1) {
        senses.push({
          partOfSpeech: currentPos,
          meaningVi: cleaned,
          examples: [],
        });
      }
    } else if (line.startsWith('#:') && senses.length > 0) {
      const exampleCleaned = cleanWikiMarkup(line.slice(2));
      if (exampleCleaned) {
        const lastSense = senses[senses.length - 1];
        if (lastSense.examples.length < 3) {
          const dashSplit = exampleCleaned.split(/\s+[—–-]{1,2}\s+/);
          if (dashSplit.length >= 2) {
            lastSense.examples.push({
              en: dashSplit[0].trim(),
              vi: dashSplit.slice(1).join(' — ').trim(),
            });
          } else {
            lastSense.examples.push({ en: exampleCleaned, vi: '' });
          }
        }
      }
    }
  }

  return senses.slice(0, 15);
}

/**
 * Fetch Vietnamese definitions from vi.wiktionary.org.
 */
export async function fetchWiktionaryVi(word) {
  const url = `https://vi.wiktionary.org/w/api.php?action=parse&page=${encodeURIComponent(
    word
  )}&prop=wikitext&format=json&formatversion=2`;

  try {
    const res = await fetchWithTimeout(url, {
      headers: {
        'User-Agent': 'LookEngApp/1.0 (personal learning app)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;

    const json = await res.json().catch(() => null);
    const wikitext = json?.parse?.wikitext;
    if (!wikitext) return null;

    const senses = parseWiktionaryWikitext(wikitext);
    if (senses.length === 0) return null;

    return {
      senses,
      source: {
        name: 'Wiktionary tiếng Việt',
        url: `https://vi.wiktionary.org/wiki/${encodeURIComponent(word)}`,
        license: 'CC BY-SA 4.0',
      },
    };
  } catch {
    return null;
  }
}
