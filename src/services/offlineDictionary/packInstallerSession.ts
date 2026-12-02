import type { OfflineDictionaryEngine } from './engine';
import {
  classifyPackInstallError,
  type PackUiError,
} from './packPresentation';
import type {
  InstallPackOptions,
  InstallPackResult,
  PackDownloadProgress,
} from './types';

export interface ActivePackDownloadState {
  packId: string;
  progress: PackDownloadProgress | null;
}

export interface PackInstallerSessionSnapshot {
  activeDownloads: Record<string, ActivePackDownloadState>;
  errorsByPack: Record<string, PackUiError>;
}

type SessionListener = () => void;

const activeControllers = new Map<string, AbortController>();
const activeProgress = new Map<string, PackDownloadProgress | null>();
const errorsByPack = new Map<string, PackUiError>();
const listeners = new Set<SessionListener>();

let cachedSnapshot: PackInstallerSessionSnapshot = {
  activeDownloads: {},
  errorsByPack: {},
};

function rebuildSnapshot(): void {
  const nextDownloads: Record<string, ActivePackDownloadState> = {};
  for (const [packId, progress] of activeProgress.entries()) {
    nextDownloads[packId] = { packId, progress };
  }
  const nextErrors: Record<string, PackUiError> = {};
  for (const [packId, err] of errorsByPack.entries()) {
    nextErrors[packId] = err;
  }
  cachedSnapshot = {
    activeDownloads: nextDownloads,
    errorsByPack: nextErrors,
  };
}

function notifyListeners(): void {
  rebuildSnapshot();
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribePackInstallerSession(listener: SessionListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPackInstallerSessionSnapshot(): PackInstallerSessionSnapshot {
  return cachedSnapshot;
}

export function clearPackSessionError(packId: string): void {
  if (errorsByPack.delete(packId)) {
    notifyListeners();
  }
}

export function clearAllPackSessionState(): void {
  for (const controller of activeControllers.values()) {
    controller.abort();
  }
  activeControllers.clear();
  activeProgress.clear();
  errorsByPack.clear();
  notifyListeners();
}

export function cancelPackInstallInSession(packId: string): boolean {
  const controller = activeControllers.get(packId);
  if (!controller) return false;
  controller.abort();
  return true;
}

/**
 * Triggers a pack install on the singleton `OfflineDictionaryEngine`, forwarding real
 * `onProgress` events and `AbortController` cancellation across route changes without
 * duplicating IndexedDB state or risking stale cross-pack updates.
 */
export async function runPackInstallInSession(
  engine: Pick<OfflineDictionaryEngine, 'installOfflinePack'>,
  packId: string,
  options?: Omit<InstallPackOptions, 'signal' | 'onProgress'> & {
    onFinished?: (result: InstallPackResult) => void;
  }
): Promise<InstallPackResult> {
  if (activeControllers.has(packId)) {
    return engine.installOfflinePack(packId, {
      datasetVersion: options?.datasetVersion,
      allowNetwork: options?.allowNetwork,
      timeoutMs: options?.timeoutMs,
      concurrency: options?.concurrency,
    });
  }

  const controller = new AbortController();
  activeControllers.set(packId, controller);
  activeProgress.set(packId, null);
  errorsByPack.delete(packId);
  notifyListeners();

  try {
    const result = await engine.installOfflinePack(packId, {
      datasetVersion: options?.datasetVersion,
      allowNetwork: options?.allowNetwork,
      timeoutMs: options?.timeoutMs,
      concurrency: options?.concurrency,
      signal: controller.signal,
      onProgress: (progress) => {
        if (progress.packId !== packId) return;
        activeProgress.set(packId, progress);
        notifyListeners();
      },
    });

    if (!result.ok) {
      errorsByPack.set(
        packId,
        classifyPackInstallError(result.errorCode, result.errorDetail, {
          hasValidatedPartialShards: result.installedShardIds.length > 0,
        })
      );
    } else {
      errorsByPack.delete(packId);
    }

    activeControllers.delete(packId);
    activeProgress.delete(packId);
    notifyListeners();
    options?.onFinished?.(result);
    return result;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    errorsByPack.set(packId, classifyPackInstallError('failed', detail));
    activeControllers.delete(packId);
    activeProgress.delete(packId);
    notifyListeners();
    const fallback: InstallPackResult = {
      ok: false,
      packId,
      status: 'failed',
      datasetVersion: options?.datasetVersion ?? '',
      packVersion: '',
      resolvedPackIds: [],
      installedShardIds: [],
      skippedAlreadyInstalledShardIds: [],
      failedShardId: null,
      downloadedBytes: 0,
      totalCompressedBytes: 0,
      errorCode: 'failed',
      errorDetail: detail,
    };
    options?.onFinished?.(fallback);
    return fallback;
  }
}
