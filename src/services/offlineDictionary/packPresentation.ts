import { formatByteSize } from './preferences';
import type {
  OfflinePackDefinition,
  OfflinePackStatusSummary,
  PackDownloadProgress,
  PacksManifest,
  ResolvedPackInstallPlan,
  StorageEstimateInfo,
} from './types';

export type PackUiStatus =
  | 'not_installed'
  | 'downloading'
  | 'partial'
  | 'installed'
  | 'needs_update'
  | 'failed';

export type PackErrorCategory =
  | 'network'
  | 'storage'
  | 'checksum'
  | 'version'
  | 'cancelled'
  | 'unknown';

export interface PackUiError {
  category: PackErrorCategory;
  title: string;
  detail: string;
  canRetry: boolean;
}

export interface PackInstallConfirmDetails {
  pack: OfflinePackDefinition;
  isResume: boolean;
  requiresConfirmation: boolean;
  additionalCompressedBytes: number;
  additionalStorageBytes: number;
  totalCompressedBytes: number;
  totalStorageBytes: number;
  alreadySavedCompressedBytes: number;
  alreadyInstalledShardCount: number;
  missingShardCount: number;
  totalShardCount: number;
  includedPackNames: string[];
  storageEstimateSupported: boolean;
  availableStorageBytes: number | null;
  hasInsufficientStorageWarning: boolean;
  scopeNote: string;
}

export interface PackRemoveConfirmDetails {
  pack: OfflinePackDefinition;
  canRemoveSafely: boolean;
  blockedByPackNames: string[];
  preservedPackNames: string[];
  installedShardCount: number;
  estimatedFreedBytes: number;
}

export interface InstalledPacksOverview {
  installedBasePackCount: number;
  totalBasePackCount: number;
  hasFullBundleInstalled: boolean;
  summaryLabel: string;
}

const PACK_DISPLAY_ORDER: readonly string[] = [
  'core-single-word',
  'phrasal-verbs-open',
  'expressions-koreader',
  'extended-multiword',
  'full-offline-dictionary',
];

const SIGNIFICANT_DOWNLOAD_THRESHOLD_BYTES = 1024 * 1024; // 1 MiB compressed or storage

export function sortPackSummaries(
  summaries: readonly OfflinePackStatusSummary[]
): OfflinePackStatusSummary[] {
  return [...summaries].sort((a, b) => {
    const idxA = PACK_DISPLAY_ORDER.indexOf(a.pack.packId);
    const idxB = PACK_DISPLAY_ORDER.indexOf(b.pack.packId);
    const rankA = idxA === -1 ? PACK_DISPLAY_ORDER.length : idxA;
    const rankB = idxB === -1 ? PACK_DISPLAY_ORDER.length : idxB;
    if (rankA !== rankB) return rankA - rankB;
    return a.pack.displayName.localeCompare(b.pack.displayName, 'vi');
  });
}

export function getPackScopeNote(pack: OfflinePackDefinition): string {
  if (pack.packKind === 'composite_bundle') {
    return 'Gói tổng hợp: tự động bỏ qua dữ liệu đã có và không lưu trùng lặp giữa các gói.';
  }
  if (pack.packId === 'core-single-word' || pack.recommendedDefault) {
    return 'Khuyên dùng để bắt đầu — bao phủ phần lớn từ đơn, biến thể chia thì/số nhiều, từ vựng EnglishCue, mạng nghĩa Open English WordNet 2025+ và tiếng lóng SlangLane (CC BY 4.0).';
  }
  if (pack.packId === 'phrasal-verbs-open' || pack.classificationConfidence === 'heuristic_medium') {
    return 'Lọc theo quy tắc từ nguồn mở kết hợp EnglishCue (CC BY 4.0); bổ sung cho bộ cụm động từ chuẩn có sẵn trong LookEng.';
  }
  if (
    pack.packId === 'expressions-koreader' ||
    pack.classificationConfidence === 'native_pos_heterogeneous'
  ) {
    return 'Gồm các mục gắn nhãn phrase từ KOReader (tục ngữ, cụm câu, viết tắt), cụm từ theo chủ đề EnglishCue và cụm tiếng lóng hiện đại SlangLane (CC BY 4.0), không phải từ điển thành ngữ đầy đủ.';
  }
  if (pack.packId === 'extended-multiword' || pack.classificationConfidence === 'high_mixed_domain') {
    return 'Gồm danh từ ghép thông dụng, thành ngữ/collocations EnglishCue (CC BY 4.0), danh từ riêng, thuật ngữ Open English WordNet 2025+ và cụm từ hiện đại SlangLane.';
  }
  return 'Dữ liệu từ điển mở đa nguồn (bao gồm EnglishCue, Open English WordNet 2025+, SlangLane CC BY 4.0) và thuật ngữ chuyên ngành đã kiểm định giấy phép.';
}

export function getFriendlyPackDescription(pack: OfflinePackDefinition): string {
  return pack.description
    .replace(/\bClean Core\b/gi, 'từ điển mở')
    .replace(/\bthichhoc-dict\b/gi, 'Thichhoc Dictionary')
    .replace(/\bKOReader EN–VI\b/g, 'KOReader English–Vietnamese')
    .replace(/\(chế độ cá nhân\)/g, '(bản cá nhân)')
    .replace(/\(bản sử dụng cá nhân, không lưu trùng lặp\)/g, '(bản cá nhân, không lưu trùng lặp)');
}

export function resolvePackUiStatus(
  summary: OfflinePackStatusSummary,
  liveProgress?: PackDownloadProgress | null
): PackUiStatus {
  const validLive =
    liveProgress &&
    liveProgress.packId === summary.pack.packId &&
    liveProgress.datasetVersion === summary.pack.datasetVersion
      ? liveProgress
      : null;

  if (summary.status === 'downloading' || validLive?.status === 'downloading') {
    return 'downloading';
  }

  if (summary.status === 'installed') {
    if (
      summary.record &&
      (summary.record.packVersion !== summary.pack.packVersion ||
        summary.record.sha256 !== summary.pack.sha256)
    ) {
      return 'needs_update';
    }
    return 'installed';
  }

  if (summary.status === 'partial') {
    return 'partial';
  }

  if (summary.status === 'failed') {
    if (summary.record?.lastErrorCode === 'aborted' && summary.installedShardCount === 0) {
      return 'not_installed';
    }
    return 'failed';
  }

  return 'not_installed';
}

export function getPackStatusLabel(status: PackUiStatus): string {
  switch (status) {
    case 'not_installed':
      return 'Chưa cài đặt';
    case 'downloading':
      return 'Đang tải';
    case 'partial':
      return 'Cài đặt một phần';
    case 'installed':
      return 'Đã cài đặt';
    case 'needs_update':
      return 'Cần cập nhật';
    case 'failed':
      return 'Lỗi';
  }
}

export function classifyPackInstallError(
  errorCode?: string | null,
  errorDetail?: string | null,
  context?: { hasValidatedPartialShards?: boolean }
): PackUiError {
  const code = (errorCode ?? '').toLowerCase();
  const detail = errorDetail?.trim() ?? '';
  const partialNote = context?.hasValidatedPartialShards
    ? ' Các phần đã xác thực trước đó vẫn được giữ nguyên.'
    : '';

  if (code === 'aborted') {
    return {
      category: 'cancelled',
      title: 'Đã hủy tải xuống',
      detail: `Quá trình tải đã dừng theo yêu cầu.${partialNote}`,
      canRetry: true,
    };
  }

  if (code === 'interrupted') {
    return {
      category: 'network',
      title: 'Quá trình tải trước đó bị gián đoạn',
      detail: `Tác vụ tải đã dừng khi đóng ứng dụng hoặc tải lại trang.${partialNote} Nhấn để tiếp tục tải.`,
      canRetry: true,
    };
  }

  if (code === 'unavailable_offline' || /offline|network|fetch/i.test(code)) {
    return {
      category: 'network',
      title: 'Mất kết nối mạng',
      detail: `Không thể tải gói từ điển khi thiết bị đang ngoại tuyến hoặc mạng gián đoạn.${partialNote}`,
      canRetry: true,
    };
  }

  if (code === 'insufficient_storage' || code === 'quota_exceeded') {
    return {
      category: 'storage',
      title: 'Không đủ dung lượng lưu trữ',
      detail:
        detail ||
        `Bộ nhớ trình duyệt không còn đủ dung lượng ước tính cho gói này.${partialNote} Hãy thử cài gói nhỏ hơn hoặc giải phóng bộ nhớ.`,
      canRetry: true,
    };
  }

  if (code === 'storage_error') {
    return {
      category: 'storage',
      title: 'Lỗi bộ nhớ lưu trữ trình duyệt',
      detail: `Không thể đọc hoặc ghi dữ liệu từ điển vào bộ nhớ thiết bị.${partialNote}`,
      canRetry: true,
    };
  }

  if (
    code === 'corrupted' ||
    code.includes('checksum') ||
    code.includes('sha256') ||
    code === 'json_parse_error' ||
    code === 'invalid_record' ||
    code === 'gzip_decompress_error'
  ) {
    return {
      category: 'checksum',
      title: 'Kiểm tra toàn vẹn dữ liệu thất bại',
      detail: `Tệp tải về không khớp mã kiểm tra SHA-256 nên đã bị từ chối để bảo vệ dữ liệu.${partialNote}`,
      canRetry: true,
    };
  }

  if (code === 'version_mismatch' || code === 'http_404' || /\bhttp 404\b/i.test(detail)) {
    return {
      category: 'version',
      title: code === 'http_404' || /\bhttp 404\b/i.test(detail)
        ? 'Không tìm thấy mảnh dữ liệu trên máy chủ (HTTP 404)'
        : 'Phiên bản dữ liệu không khớp',
      detail: `Danh sách gói trên máy chủ đã thay đổi so với dữ liệu đang lưu trên thiết bị.${partialNote} Hãy tải lại danh sách gói hoặc cập nhật bộ dữ liệu mới rồi thử lại.`,
      canRetry: true,
    };
  }

  return {
    category: 'unknown',
    title: 'Không thể hoàn tất tải gói',
    detail: `${detail || 'Đã xảy ra sự cố khi tải dữ liệu.'}${partialNote}`,
    canRetry: true,
  };
}

export function shouldConfirmPackInstall(
  additionalCompressedBytes: number,
  additionalStorageBytes: number,
  packKind: OfflinePackDefinition['packKind']
): boolean {
  if (packKind === 'composite_bundle') return true;
  return (
    additionalCompressedBytes >= SIGNIFICANT_DOWNLOAD_THRESHOLD_BYTES ||
    additionalStorageBytes >= SIGNIFICANT_DOWNLOAD_THRESHOLD_BYTES
  );
}

export function buildInstallConfirmDetails(params: {
  summary: OfflinePackStatusSummary;
  plan?: ResolvedPackInstallPlan | null;
  manifest?: PacksManifest | null;
  browserEstimate?: StorageEstimateInfo | null;
}): PackInstallConfirmDetails {
  const { summary, plan, manifest, browserEstimate } = params;
  const { pack } = summary;

  const additionalCompressedBytes =
    plan?.remainingCompressedBytes ?? summary.remainingCompressedBytes;
  const additionalStorageBytes =
    plan?.remainingEstimatedStorageBytes ?? summary.remainingEstimatedStorageBytes;
  const totalCompressedBytes = plan?.totalCompressedBytes ?? pack.compressedSizeBytes;
  const totalStorageBytes = plan?.estimatedStorageSizeBytes ?? summary.estimatedStorageSizeBytes;
  const alreadyInstalledShardCount =
    plan?.alreadyInstalledShardIds.length ?? summary.installedShardCount;
  const missingShardCount = plan?.missingShardIds.length ?? summary.missingShardCount;
  const totalShardCount = plan?.requiredShardIds.length ?? summary.totalShardCount;
  const alreadySavedCompressedBytes = Math.max(0, totalCompressedBytes - additionalCompressedBytes);

  const packNameById = new Map<string, string>();
  for (const p of manifest?.packs ?? []) {
    packNameById.set(p.packId, p.displayName);
  }

  const orderedIds = plan?.orderedPackIds ?? [...pack.dependencies, pack.packId];
  const includedPackNames = orderedIds
    .filter((id) => id !== pack.packId || pack.packKind === 'base_segment')
    .map((id) => packNameById.get(id) ?? id);

  const storageEstimateSupported = Boolean(
    browserEstimate?.supported && browserEstimate.availableBytes !== null
  );
  const availableStorageBytes = storageEstimateSupported
    ? (browserEstimate?.availableBytes ?? null)
    : null;
  const hasInsufficientStorageWarning =
    storageEstimateSupported &&
    availableStorageBytes !== null &&
    additionalStorageBytes > 0 &&
    availableStorageBytes < additionalStorageBytes;

  return {
    pack,
    isResume: summary.status === 'partial' || alreadyInstalledShardCount > 0,
    requiresConfirmation: shouldConfirmPackInstall(
      additionalCompressedBytes,
      additionalStorageBytes,
      pack.packKind
    ),
    additionalCompressedBytes,
    additionalStorageBytes,
    totalCompressedBytes,
    totalStorageBytes,
    alreadySavedCompressedBytes,
    alreadyInstalledShardCount,
    missingShardCount,
    totalShardCount,
    includedPackNames,
    storageEstimateSupported,
    availableStorageBytes,
    hasInsufficientStorageWarning,
    scopeNote: getPackScopeNote(pack),
  };
}

export function buildRemoveConfirmDetails(params: {
  summary: OfflinePackStatusSummary;
  allSummaries: readonly OfflinePackStatusSummary[];
}): PackRemoveConfirmDetails {
  const { summary, allSummaries } = params;
  const nameById = new Map(allSummaries.map((s) => [s.pack.packId, s.pack.displayName]));

  const blockedByPackNames = summary.dependentInstalledPackIds.map(
    (id) => nameById.get(id) ?? id
  );

  const preservedPackNames = allSummaries
    .filter(
      (s) =>
        s.pack.packId !== summary.pack.packId &&
        (s.status === 'installed' || s.status === 'partial') &&
        !summary.dependentInstalledPackIds.includes(s.pack.packId)
    )
    .map((s) => s.pack.displayName);

  const estimatedFreedBytes = Math.max(
    0,
    summary.estimatedStorageSizeBytes - summary.remainingEstimatedStorageBytes
  );

  return {
    pack: summary.pack,
    canRemoveSafely: summary.canRemoveSafely,
    blockedByPackNames,
    preservedPackNames,
    installedShardCount: summary.installedShardCount,
    estimatedFreedBytes,
  };
}

export function computeInstalledPacksOverview(
  summaries: readonly OfflinePackStatusSummary[]
): InstalledPacksOverview {
  const basePacks = summaries.filter((s) => s.pack.packKind === 'base_segment');
  const installedBase = basePacks.filter(
    (s) => resolvePackUiStatus(s) === 'installed' || resolvePackUiStatus(s) === 'needs_update'
  );
  const fullBundle = summaries.find((s) => s.pack.packId === 'full-offline-dictionary');
  const hasFullBundleInstalled = fullBundle
    ? resolvePackUiStatus(fullBundle) === 'installed' ||
      resolvePackUiStatus(fullBundle) === 'needs_update'
    : false;

  const totalBasePackCount = basePacks.length;
  const installedBasePackCount = installedBase.length;

  let summaryLabel = 'Chưa cài gói nào';
  if (hasFullBundleInstalled && totalBasePackCount > 0) {
    summaryLabel = `Đầy đủ (${installedBasePackCount}/${totalBasePackCount} gói thành phần)`;
  } else if (installedBasePackCount > 0) {
    summaryLabel = `${installedBasePackCount}/${totalBasePackCount} gói`;
  } else if (summaries.some((s) => s.status === 'partial')) {
    summaryLabel = 'Đang cài một phần';
  }

  return {
    installedBasePackCount,
    totalBasePackCount,
    hasFullBundleInstalled,
    summaryLabel,
  };
}

export function formatProgressSummaryText(progress: PackDownloadProgress): {
  percent: number;
  shardsText: string;
  bytesText: string;
} {
  const totalBytes = Math.max(progress.totalCompressedBytes, 0);
  const downloadedBytes = Math.min(Math.max(progress.downloadedBytes, 0), totalBytes || progress.downloadedBytes);
  const ratio =
    totalBytes > 0
      ? downloadedBytes / totalBytes
      : progress.totalShards > 0
      ? progress.completedShards / progress.totalShards
      : 0;
  const percent = Math.max(0, Math.min(100, Math.round(ratio * 100)));

  return {
    percent,
    shardsText: `${progress.completedShards.toLocaleString('vi-VN')} / ${progress.totalShards.toLocaleString('vi-VN')} phần`,
    bytesText:
      totalBytes > 0
        ? `${formatByteSize(downloadedBytes)} / ${formatByteSize(totalBytes)}`
        : formatByteSize(downloadedBytes),
  };
}
