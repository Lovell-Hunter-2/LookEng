import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInMemoryOfflineDictStorage } from './database';
import { OfflineDictionaryEngine } from './engine';
import { parsePacksManifestJson } from './normalization';
import {
  buildInstallConfirmDetails,
  buildRemoveConfirmDetails,
  classifyPackInstallError,
  computeInstalledPacksOverview,
  formatProgressSummaryText,
  getPackScopeNote,
  getPackStatusLabel,
  resolvePackUiStatus,
  sortPackSummaries,
} from './packPresentation';
import {
  cancelPackInstallInSession,
  clearAllPackSessionState,
  getPackInstallerSessionSnapshot,
  runPackInstallInSession,
  subscribePackInstallerSession,
} from './packInstallerSession';
import { db as traTuDb } from '../db';
import { OfflinePackInstallDialog, OfflinePackRemoveDialog } from '../../components/OfflinePackDialogs';
import type {
  OfflineDictPackRecord,
  OfflinePackDefinition,
  OfflinePackStatusSummary,
  PackDownloadProgress,
  PacksManifest,
} from './types';

const ROOT_DIR = process.cwd();
const PACKS_MANIFEST_PATH = path.join(ROOT_DIR, 'public', 'dict-pack', 'packs-manifest.json');
const DICT_PACK_DIR = path.join(ROOT_DIR, 'public', 'dict-pack');

function loadProductionManifest(): PacksManifest {
  const raw = JSON.parse(fs.readFileSync(PACKS_MANIFEST_PATH, 'utf-8')) as unknown;
  return parsePacksManifestJson(raw);
}

function buildMockFetcher(
  files: Map<string, Uint8Array>,
  options?: { failUrls?: Set<string>; delayMs?: number; onRequest?: (url: string) => void }
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    options?.onRequest?.(urlStr);

    if (init?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (options?.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
    }
    if (options?.failUrls?.has(urlStr)) {
      throw new Error(`Simulated network failure for ${urlStr}`);
    }

    const rel = urlStr.replace(/^\/dict-pack\/?/, '');
    const key = `/dict-pack/${rel}`;
    const bytes = files.get(key);
    if (!bytes) {
      return new Response('Not Found', { status: 404 });
    }
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: { 'Content-Type': urlStr.endsWith('.json') ? 'application/json' : 'application/gzip' },
    });
  }) as typeof fetch;
}

function loadDiskPackFiles(manifest: PacksManifest, packIds: string[]): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  files.set('/dict-pack/packs-manifest.json', fs.readFileSync(PACKS_MANIFEST_PATH));
  for (const pack of manifest.packs) {
    if (!packIds.includes(pack.packId)) continue;
    for (const shard of pack.shards) {
      const fullPath = path.join(DICT_PACK_DIR, shard.relativePath);
      files.set(`/dict-pack/${shard.relativePath}`, fs.readFileSync(fullPath));
    }
  }
  return files;
}

test('1. Production manifest metadata maps cleanly to all 5 pack cards with honest scope notes', async () => {
  const manifest = loadProductionManifest();
  const storage = createInMemoryOfflineDictStorage();
  const files = loadDiskPackFiles(manifest, []);
  const engine = new OfflineDictionaryEngine({
    assetBaseUrl: '/dict-pack',
    storage,
    fetchFn: buildMockFetcher(files),
    isOnlineFn: () => true,
  });

  const listed = await engine.listPacksWithStatus();
  assert.equal(listed.ok, true);
  if (!listed.ok) return;

  const sorted = sortPackSummaries(listed.packs);
  assert.deepEqual(
    sorted.map((s) => s.pack.packId),
    [
      'core-single-word',
      'phrasal-verbs-open',
      'expressions-koreader',
      'extended-multiword',
      'full-offline-dictionary',
    ]
  );

  const core = sorted[0];
  assert.equal(core.pack.recommendedDefault, true);
  assert.equal(core.pack.entryCount, 161608);
  assert.equal(core.pack.senseCount, 376750);
  assert.equal(resolvePackUiStatus(core), 'not_installed');
  assert.equal(getPackStatusLabel('not_installed'), 'Chưa cài đặt');

  const koreader = sorted[2];
  assert.match(getPackScopeNote(koreader.pack), /không phải từ điển thành ngữ đầy đủ/i);

  const phrasal = sorted[1];
  assert.match(getPackScopeNote(phrasal.pack), /quy tắc/i);

  const full = sorted[4];
  assert.equal(full.pack.packKind, 'composite_bundle');
  assert.equal(full.pack.entryCount, 260151);
  assert.equal(full.pack.senseCount, 498967);
  assert.match(getPackScopeNote(full.pack), /không lưu trùng lặp/i);

  const overview = computeInstalledPacksOverview(sorted);
  assert.equal(overview.installedBasePackCount, 0);
  assert.equal(overview.totalBasePackCount, 4);
  assert.equal(overview.hasFullBundleInstalled, false);
  assert.equal(overview.summaryLabel, 'Chưa cài gói nào');
});

test('2. Resolve UI statuses (installed, partial, needs_update, downloading, failed) and stale progress protection', () => {
  const manifest = loadProductionManifest();
  const coreDef = manifest.packs.find((p) => p.packId === 'core-single-word')!;

  const baseSummary: OfflinePackStatusSummary = {
    pack: coreDef,
    status: 'installed',
    record: {
      pk: `${manifest.datasetVersion}:${coreDef.packId}`,
      packId: coreDef.packId,
      datasetVersion: manifest.datasetVersion,
      packVersion: coreDef.packVersion,
      packKind: coreDef.packKind,
      status: 'installed',
      requiredShardIds: coreDef.requiredShardIds,
      installedShardIds: coreDef.requiredShardIds,
      dependencies: [],
      sha256: coreDef.sha256,
      installedAt: 1000,
      lastUpdatedAt: 1000,
    },
    installedShardCount: coreDef.shardCount,
    totalShardCount: coreDef.shardCount,
    missingShardCount: 0,
    downloadedCompressedBytes: coreDef.compressedSizeBytes,
    remainingCompressedBytes: 0,
    estimatedStorageSizeBytes: coreDef.estimatedStorageSizeBytes,
    remainingEstimatedStorageBytes: 0,
    dependentInstalledPackIds: [],
    canRemoveSafely: true,
  };

  assert.equal(resolvePackUiStatus(baseSummary), 'installed');

  const staleVersionSummary: OfflinePackStatusSummary = {
    ...baseSummary,
    record: {
      ...(baseSummary.record as OfflineDictPackRecord),
      packVersion: '4B3B.0',
    },
  };
  assert.equal(resolvePackUiStatus(staleVersionSummary), 'needs_update');
  assert.equal(getPackStatusLabel('needs_update'), 'Cần cập nhật');

  // Stale progress for a different packId must NOT mark core-single-word as downloading
  const wrongPackProgress: PackDownloadProgress = {
    packId: 'phrasal-verbs-open',
    datasetVersion: manifest.datasetVersion,
    status: 'downloading',
    totalShards: 6,
    completedShards: 2,
    skippedAlreadyInstalledShards: 0,
    currentShardId: 'phrasal-verbs-open:e-other',
    totalCompressedBytes: 632686,
    downloadedBytes: 200000,
    remainingCompressedBytes: 432686,
  };
  assert.equal(
    resolvePackUiStatus({ ...baseSummary, status: 'not_installed', record: null }, wrongPackProgress),
    'not_installed'
  );

  // Matching live progress switches status to downloading
  const coreProgress: PackDownloadProgress = {
    ...wrongPackProgress,
    packId: 'core-single-word',
    totalShards: coreDef.shardCount,
  };
  assert.equal(
    resolvePackUiStatus({ ...baseSummary, status: 'not_installed', record: null }, coreProgress),
    'downloading'
  );
  const progressText = formatProgressSummaryText({
    ...coreProgress,
    totalShards: 10,
    completedShards: 3,
    totalCompressedBytes: 1000,
    downloadedBytes: 350,
    remainingCompressedBytes: 650,
  });
  assert.equal(progressText.percent, 35);
  assert.equal(progressText.shardsText, '3 / 10 phần');

  // Aborted with 0 shards degrades calmly back to not_installed
  const abortedZeroSummary: OfflinePackStatusSummary = {
    ...baseSummary,
    status: 'failed',
    installedShardCount: 0,
    missingShardCount: coreDef.shardCount,
    record: {
      ...(baseSummary.record as OfflineDictPackRecord),
      status: 'failed',
      installedShardIds: [],
      lastErrorCode: 'aborted',
    },
  };
  assert.equal(resolvePackUiStatus(abortedZeroSummary), 'not_installed');
});

test('3. Install confirmation calculates exact additional bytes & storage quota warnings, and renders dialog markup', async () => {
  const manifest = loadProductionManifest();
  const files = loadDiskPackFiles(manifest, ['expressions-koreader']);
  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    assetBaseUrl: '/dict-pack',
    storage,
    fetchFn: buildMockFetcher(files),
    isOnlineFn: () => true,
    storageEstimateFn: async () => ({
      supported: true,
      quotaBytes: 200 * 1024 * 1024,
      usageBytes: 50 * 1024 * 1024,
      availableBytes: 150 * 1024 * 1024,
    }),
  });

  // Install expressions-koreader (72,046 B gz, 2 shards)
  const installSmall = await engine.installOfflinePack('expressions-koreader');
  assert.equal(installSmall.ok, true);

  const listed = await engine.listPacksWithStatus();
  assert.equal(listed.ok, true);
  if (!listed.ok) return;

  const fullSummary = listed.packs.find((p) => p.pack.packId === 'full-offline-dictionary')!;
  const fullPlan = await engine.resolvePackInstallPlan('full-offline-dictionary', {
    allowNetwork: false,
  });
  assert.equal(fullPlan.ok, true);
  if (!fullPlan.ok) return;

  const stats = await engine.getDictionaryStorageStats();
  const confirmDetails = buildInstallConfirmDetails({
    summary: fullSummary,
    plan: fullPlan.plan,
    manifest: listed.manifest,
    browserEstimate: stats.browserEstimate,
  });

  const expressionsDef = manifest.packs.find((p) => p.packId === 'expressions-koreader')!;
  const fullDef = manifest.packs.find((p) => p.packId === 'full-offline-dictionary')!;

  // Exact additional compressed bytes excludes already-installed expressions-koreader
  assert.equal(confirmDetails.alreadyInstalledShardCount, expressionsDef.shardCount);
  assert.equal(confirmDetails.alreadySavedCompressedBytes, expressionsDef.compressedSizeBytes);
  assert.equal(
    confirmDetails.additionalCompressedBytes,
    fullDef.compressedSizeBytes - expressionsDef.compressedSizeBytes
  );
  assert.equal(confirmDetails.hasInsufficientStorageWarning, true);
  assert.equal(confirmDetails.includedPackNames.length, 4);

  const html = renderToStaticMarkup(
    React.createElement(OfflinePackInstallDialog, {
      details: confirmDetails,
      isOnline: true,
      onConfirm: () => {},
      onCancel: () => {},
    })
  );
  assert.match(html, /Toàn bộ từ điển offline Anh–Việt/);
  assert.match(html, /Dung lượng trống có thể không đủ/);
  assert.match(html, /Đã có sẵn trên thiết bị/);
});

test('4. Session bridge forwards real progress, handles failure/retry, and cleans up after completion', async () => {
  clearAllPackSessionState();
  const manifest = loadProductionManifest();
  const files = loadDiskPackFiles(manifest, ['expressions-koreader', 'phrasal-verbs-open']);
  const phrasalDef = manifest.packs.find((p) => p.packId === 'phrasal-verbs-open')!;
  const failingUrl = `/dict-pack/${phrasalDef.shards[3].relativePath}`;
  const failUrls = new Set<string>([failingUrl]);

  const storage = createInMemoryOfflineDictStorage();
  let simulateOnline = true;
  const engine = new OfflineDictionaryEngine({
    assetBaseUrl: '/dict-pack',
    storage,
    fetchFn: buildMockFetcher(files, {
      failUrls,
      onRequest: (url) => {
        if (url === failingUrl) {
          simulateOnline = false;
        }
      },
    }),
    isOnlineFn: () => simulateOnline,
  });

  // Pre-cache packs-manifest online first
  const onlineEngine = new OfflineDictionaryEngine({
    assetBaseUrl: '/dict-pack',
    storage,
    fetchFn: buildMockFetcher(files),
    isOnlineFn: () => true,
  });
  await onlineEngine.loadPacksManifest();

  const progressSnapshots: number[] = [];
  const unsubscribe = subscribePackInstallerSession(() => {
    const snap = getPackInstallerSessionSnapshot();
    const prog = snap.activeDownloads['phrasal-verbs-open']?.progress;
    if (prog) {
      progressSnapshots.push(prog.completedShards);
    }
  });

  // First test real network-offline failure mid-pack via session bridge
  const netFailRes = await runPackInstallInSession(engine, 'phrasal-verbs-open', {
    concurrency: 1,
  });
  assert.equal(netFailRes.ok, false);
  assert.equal(netFailRes.installedShardIds.length, 3);
  const netErrSnap = getPackInstallerSessionSnapshot().errorsByPack['phrasal-verbs-open'];
  assert.ok(netErrSnap);
  assert.equal(netErrSnap.category, 'network');
  assert.equal(netErrSnap.canRetry, true);
  assert.ok(progressSnapshots.length > 0);
  assert.deepEqual(getPackInstallerSessionSnapshot().activeDownloads, {});

  // Retry phrasal-verbs-open online -> resumes only remaining shards and succeeds
  const pvSuccess = await runPackInstallInSession(onlineEngine, 'phrasal-verbs-open', {
    concurrency: 1,
  });
  assert.equal(pvSuccess.ok, true);
  assert.equal(pvSuccess.skippedAlreadyInstalledShardIds.length, 3);
  assert.equal(getPackInstallerSessionSnapshot().errorsByPack['phrasal-verbs-open'], undefined);

  // Now test checksum corruption mid-pack -> preserves first shard, rejects bad shard, retries cleanly
  const corruptFiles = new Map(files);
  const exprDef = manifest.packs.find((p) => p.packId === 'expressions-koreader')!;
  const corruptRel = `/dict-pack/${exprDef.shards[1].relativePath}`;
  const validGunzip = gunzipSync(Buffer.from(files.get(corruptRel)!));
  corruptFiles.set(corruptRel, gzipSync(Buffer.concat([validGunzip, Buffer.from('\n{}')])));

  const corruptEngine = new OfflineDictionaryEngine({
    assetBaseUrl: '/dict-pack',
    storage,
    fetchFn: buildMockFetcher(corruptFiles),
    isOnlineFn: () => true,
  });

  const corruptRes = await runPackInstallInSession(corruptEngine, 'expressions-koreader', {
    concurrency: 1,
  });
  assert.equal(corruptRes.ok, false);
  const errSnap = getPackInstallerSessionSnapshot().errorsByPack['expressions-koreader'];
  assert.ok(errSnap);
  assert.equal(errSnap.category, 'checksum');
  assert.equal(errSnap.canRetry, true);

  // Retry with clean fetcher -> resumes only missing shard and clears error
  const retryRes = await runPackInstallInSession(onlineEngine, 'expressions-koreader', {
    concurrency: 1,
  });
  assert.equal(retryRes.ok, true);
  assert.equal(retryRes.skippedAlreadyInstalledShardIds.length, 1);
  assert.equal(getPackInstallerSessionSnapshot().errorsByPack['expressions-koreader'], undefined);

  unsubscribe();
});

test('5. Session cancellation via AbortController stops cleanly without corrupting committed shards', async () => {
  clearAllPackSessionState();
  const manifest = loadProductionManifest();
  const files = loadDiskPackFiles(manifest, ['phrasal-verbs-open']);
  const storage = createInMemoryOfflineDictStorage();
  let requestCount = 0;

  const engine = new OfflineDictionaryEngine({
    assetBaseUrl: '/dict-pack',
    storage,
    fetchFn: buildMockFetcher(files, {
      delayMs: 10,
      onRequest: () => {
        requestCount += 1;
        if (requestCount >= 3) {
          cancelPackInstallInSession('phrasal-verbs-open');
        }
      },
    }),
    isOnlineFn: () => true,
  });

  const res = await runPackInstallInSession(engine, 'phrasal-verbs-open', { concurrency: 1 });
  assert.equal(res.ok, false);
  assert.equal(res.errorCode, 'aborted');
  const errSnap = getPackInstallerSessionSnapshot().errorsByPack['phrasal-verbs-open'];
  assert.equal(errSnap?.category, 'cancelled');
  assert.deepEqual(getPackInstallerSessionSnapshot().activeDownloads, {});
});

test('6. Dependency-aware removal summary & full-pack status synchronization + TraTuDB isolation', async () => {
  clearAllPackSessionState();
  const manifest = loadProductionManifest();
  // Create tiny valid subset manifest + shards for full composite testing in ms
  const exprDef = manifest.packs.find((p) => p.packId === 'expressions-koreader')!;
  const pvDef = manifest.packs.find((p) => p.packId === 'phrasal-verbs-open')!;
  const miniFullDef: OfflinePackDefinition = {
    ...manifest.packs.find((p) => p.packId === 'full-offline-dictionary')!,
    dependencies: ['expressions-koreader', 'phrasal-verbs-open'],
    requiredShardIds: [...exprDef.requiredShardIds, ...pvDef.requiredShardIds],
    shardCount: exprDef.shardCount + pvDef.shardCount,
    compressedSizeBytes: exprDef.compressedSizeBytes + pvDef.compressedSizeBytes,
    uncompressedSizeBytes: exprDef.uncompressedSizeBytes + pvDef.uncompressedSizeBytes,
    estimatedStorageSizeBytes: exprDef.estimatedStorageSizeBytes + pvDef.estimatedStorageSizeBytes,
    entryCount: exprDef.entryCount + pvDef.entryCount,
    senseCount: exprDef.senseCount + pvDef.senseCount,
    inflectionCount: exprDef.inflectionCount + pvDef.inflectionCount,
  };
  const miniManifest: PacksManifest = {
    ...manifest,
    packs: [exprDef, pvDef, miniFullDef],
  };

  const files = loadDiskPackFiles(manifest, ['expressions-koreader', 'phrasal-verbs-open']);
  files.set('/dict-pack/packs-manifest.json', new TextEncoder().encode(JSON.stringify(miniManifest)));

  const storage = createInMemoryOfflineDictStorage();
  const engine = new OfflineDictionaryEngine({
    assetBaseUrl: '/dict-pack',
    storage,
    fetchFn: buildMockFetcher(files),
    isOnlineFn: () => true,
  });

  // Install component pack + composite bundle
  assert.equal((await engine.installOfflinePack('expressions-koreader')).ok, true);
  assert.equal((await engine.installOfflinePack('full-offline-dictionary')).ok, true);

  let listed = await engine.listPacksWithStatus();
  assert.equal(listed.ok, true);
  if (!listed.ok) return;

  const exprWhileFull = listed.packs.find((p) => p.pack.packId === 'expressions-koreader')!;
  const fullSummary = listed.packs.find((p) => p.pack.packId === 'full-offline-dictionary')!;
  assert.equal(resolvePackUiStatus(fullSummary), 'installed');
  assert.equal(exprWhileFull.canRemoveSafely, false);

  const blockedRemoveDetails = buildRemoveConfirmDetails({
    summary: exprWhileFull,
    allSummaries: listed.packs,
  });
  assert.equal(blockedRemoveDetails.canRemoveSafely, false);
  assert.deepEqual(blockedRemoveDetails.blockedByPackNames, [miniFullDef.displayName]);

  const blockedDialogHtml = renderToStaticMarkup(
    React.createElement(OfflinePackRemoveDialog, {
      details: blockedRemoveDetails,
      removing: false,
      onConfirm: () => {},
      onCancel: () => {},
    })
  );
  assert.match(blockedDialogHtml, /Không thể gỡ trực tiếp gói này/);

  // Remove full bundle -> preserves expressions-koreader!
  const removeFullRes = await engine.removeOfflinePack('full-offline-dictionary');
  assert.equal(removeFullRes.removed, true);
  assert.equal(removeFullRes.retainedSharedShardIds.length, exprDef.shardCount);

  listed = await engine.listPacksWithStatus();
  assert.equal(listed.ok, true);
  if (!listed.ok) return;

  const fullAfter = listed.packs.find((p) => p.pack.packId === 'full-offline-dictionary')!;
  const exprAfter = listed.packs.find((p) => p.pack.packId === 'expressions-koreader')!;
  assert.equal(resolvePackUiStatus(fullAfter), 'partial');
  assert.equal(resolvePackUiStatus(exprAfter), 'installed');
  assert.equal(exprAfter.canRemoveSafely, true);

  // Error classifications cover storage quota, network, checksum, and clear reset
  const quotaErr = classifyPackInstallError('insufficient_storage', 'Quota exceeded');
  assert.equal(quotaErr.category, 'storage');
  const netErr = classifyPackInstallError('unavailable_offline', null, {
    hasValidatedPartialShards: true,
  });
  assert.equal(netErr.category, 'network');
  assert.match(netErr.detail, /giữ nguyên/);

  // Clearing offline dictionary clears LookEngOfflineDictDB without affecting TraTuDB schema
  await engine.clearOfflineDictionary();
  const postClearStats = await engine.getDictionaryStorageStats();
  assert.equal(postClearStats.installedShardCount, 0);
  assert.equal(traTuDb.name, 'TraTuDB');
  assert.ok(traTuDb.tables.some((t) => t.name === 'vocabEntries'));
  assert.ok(traTuDb.tables.some((t) => t.name === 'favorites'));
  assert.equal(traTuDb.tables.some((t) => t.name === 'packs'), false);
  void createHash;
});
