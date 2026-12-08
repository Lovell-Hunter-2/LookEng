import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const rulesContent = readFileSync('firestore.rules', 'utf8');
const blueprint = JSON.parse(readFileSync('firebase-blueprint.json', 'utf8')) as {
  entities: Record<string, { required?: string[]; properties: Record<string, unknown> }>;
  firestore: Record<string, unknown>;
};

describe('Firestore Security Rules — Eight Pillars & Dirty Dozen Verification', () => {
  it('enforces global default-deny catch-all at the top of documents block', () => {
    assert.match(rulesContent, /rules_version\s*=\s*'2'/);
    assert.match(rulesContent, /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/);
  });

  it('requires email_verified == true and non-anonymous provider for admin elevation while supporting all signed-in owners', () => {
    assert.match(
      rulesContent,
      /function\s+isSignedIn\(\)\s*\{\s*return\s+request\.auth\s*!=\s*null;\s*\}/
    );
    assert.match(
      rulesContent,
      /function\s+isVerifiedNonAnonymous\(\)\s*\{\s*return\s+isSignedIn\(\)\s*&&\s*request\.auth\.token\.email_verified\s*==\s*true\s*&&\s*request\.auth\.token\.firebase\.sign_in_provider\s*!=\s*'anonymous';\s*\}/
    );
    assert.match(rulesContent, /function\s+isAdmin\(\)\s*\{\s*return\s+isVerifiedNonAnonymous\(\)/);
  });

  it('protects both default Super Admin emails and never trusts unverified emails', () => {
    assert.match(rulesContent, /ngominhthuanbg1612007@gmail\.com/);
    assert.match(rulesContent, /taikhoanphubg4@gmail\.com/);
    assert.match(rulesContent, /isBootstrappedSuperAdmin\(\)/);
    assert.match(rulesContent, /existing\(\)\.protected\s*==\s*true\s*&&\s*\(incoming\(\)\.role\s*!=\s*'super_admin'\s*\|\|\s*incoming\(\)\.protected\s*!=\s*true\)/);
  });

  it('uses Split Collection PII isolation and restricts personal learning subcollections to Owner only for reads', () => {
    assert.match(rulesContent, /match\s+\/private\/info\s*\{[\s\S]*allow\s+get:\s*if\s+isValidId\(uid\)\s*&&\s*\(isOwner\(uid\)\s*\|\|\s*isAdmin\(\)\)/);
    for (const sub of ['vocab', 'favorites', 'history', 'progress', 'lists']) {
      const rx = new RegExp(`match\\s+\\/${sub}\\/\\{docId\\}[\\s\\S]*?allow\\s+get:\\s*if\\s+isValidId\\(uid\\)\\s*&&\\s*isValidId\\(docId\\)\\s*&&\\s*isOwner\\(uid\\);`);
      assert.match(rulesContent, rx, `${sub} get must strictly allow Owner only (never Admin)`);
    }
    assert.match(rulesContent, /match\s+\/learningDays\/\{day\}[\s\S]*allow\s+get:\s*if\s+isValidId\(uid\)\s*&&\s*isValidDayKey\(day\)\s*&&\s*isOwner\(uid\);/);
  });

  it('blocks blanket list queries by evaluating resource.data or isAdmin() on every collection list rule', () => {
    assert.doesNotMatch(rulesContent, /allow\s+list:\s*if\s+isSignedIn\(\)\s*;/);
    assert.doesNotMatch(rulesContent, /allow\s+read:\s*if\s+isSignedIn\(\)\s*;/);
    assert.match(rulesContent, /match\s+\/activitySessions\/\{sessionId\}[\s\S]*allow\s+list:\s*if\s+isAdmin\(\)\s*\|\|\s*\(isSignedIn\(\)\s*&&\s*resource\.data\.uid\s*==\s*request\.auth\.uid\);/);
    assert.match(rulesContent, /match\s+\/syncErrors\/\{errorId\}[\s\S]*allow\s+list:\s*if\s+isAdmin\(\)\s*\|\|\s*\(isSignedIn\(\)\s*&&\s*resource\.data\.uid\s*==\s*request\.auth\.uid\);/);
  });

  it('enforces strict hasAll + hasOnly validation blueprints and affectedKeys().hasOnly() on updates', () => {
    assert.match(rulesContent, /isValidUserProfile\(incoming\(\),\s*uid\)/);
    assert.match(rulesContent, /isValidVocabItem\(incoming\(\),\s*uid,\s*docId\)/);
    assert.match(rulesContent, /isValidActivitySession\(incoming\(\),\s*sessionId\)/);
    assert.match(rulesContent, /incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(/);
    assert.doesNotMatch(rulesContent, /activitiesJson/);
  });

  it('enforces immutable audit logs and 7-day max retention window on activitySessions and syncErrors', () => {
    assert.match(rulesContent, /match\s+\/adminLogs\/\{logId\}[\s\S]*allow\s+update,\s*delete:\s*if\s+false;/);
    assert.match(rulesContent, /data\.expiresAtMs\s*<=\s*request\.time\.toMillis\(\)\s*\+\s*604800000\s*\+\s*60000/);
  });

  it('covers every path defined in firebase-blueprint.json', () => {
    const requiredMatches = [
      '/users/{uid}',
      '/private/info',
      '/settings/preferences',
      '/vocab/{docId}',
      '/favorites/{docId}',
      '/history/{docId}',
      '/progress/{docId}',
      '/learningDays/{day}',
      '/lists/{docId}',
      '/syncMeta/state',
      '/activitySessions/{sessionId}',
      '/dailyMetrics/{day}',
      '/admins/{uid}',
      '/adminLogs/{logId}',
      '/syncErrors/{errorId}',
      '/systemMeta/{docId}',
    ];
    for (const seg of requiredMatches) {
      assert.ok(rulesContent.includes(`match ${seg}`), `Missing rule block for ${seg}`);
    }
    assert.ok(Object.keys(blueprint.firestore).length >= 16);
  });

  it('ensures client subcollection list queries include where(uid, ==, uid) required by Pillar 8 allow list rules', () => {
    const syncMgr = readFileSync('src/services/cloudSync/syncManager.ts', 'utf8');
    const acctSec = readFileSync('src/components/account/AccountCenterSection.tsx', 'utf8');
    for (const sub of ['vocab', 'favorites', 'history', 'progress', 'learningDays', 'lists']) {
      const rx = new RegExp(`collection\\(dbFs,\\s*'users',\\s*uid,\\s*'${sub}'\\),\\s*where\\('uid',\\s*'==',\\s*uid\\)`);
      assert.match(syncMgr, rx, `syncManager.ts query on ${sub} must filter by uid`);
    }
    assert.match(
      acctSec,
      /collection\(dbFs,\s*'users',\s*uid,\s*sub\),\s*where\('uid',\s*'==',\s*uid\)/,
      'AccountCenterSection deletion query must filter by uid'
    );
  });
});
