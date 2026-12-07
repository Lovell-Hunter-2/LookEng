import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DICTIONARY_INVENTORY_SNAPSHOT,
  getLearningContentInventory,
} from './staticInventory';

describe('Static Dictionary & Learning Content Inventory', () => {
  it('matches exact verified 6D6.1.0-public-domain-integrated counts and zero leaked held sources', () => {
    assert.equal(DICTIONARY_INVENTORY_SNAPSHOT.datasetVersion, '6D6.1.0-public-domain-integrated');
    assert.equal(DICTIONARY_INVENTORY_SNAPSHOT.publicEntries, 214730);
    assert.equal(DICTIONARY_INVENTORY_SNAPSHOT.publicSenses, 358074);
    assert.equal(DICTIONARY_INVENTORY_SNAPSHOT.publicInflections, 223795);
    assert.equal(DICTIONARY_INVENTORY_SNAPSHOT.packShardsTotal, 333);
    assert.equal(DICTIONARY_INVENTORY_SNAPSHOT.heldBackSummary.totalEntriesExcluded, 57404);
    assert.equal(DICTIONARY_INVENTORY_SNAPSHOT.heldBackSummary.leakedHeldOrProhibitedCount, 0);
    assert.equal(DICTIONARY_INVENTORY_SNAPSHOT.sources.length, 44);
    assert.equal(DICTIONARY_INVENTORY_SNAPSHOT.domains.length, 10);

    const domainSum = DICTIONARY_INVENTORY_SNAPSHOT.domains.reduce((a, d) => a + d.senseCount, 0);
    assert.equal(domainSum, DICTIONARY_INVENTORY_SNAPSHOT.publicDomainSensesTotal);
  });

  it('reads live learning content module totals from src/data', () => {
    const content = getLearningContentInventory();
    assert.equal(content.offlineReady, true);
    assert.equal(content.modules.length, 10);
    assert.ok(content.totalReadyAllModules > 500);
  });
});
