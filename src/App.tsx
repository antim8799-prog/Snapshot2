import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Code2,
  Download,
  FileText,
  Film,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Music,
  Package,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { CategoryName, PreviewFileItem, PreviewResponse } from './types';

const MAX_FILES = 100;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

interface QueuedFile {
  id: string;
  file: File;
  customName: string;
  selected: boolean;
}

const CATEGORY_CATALOG: Array<{
  name: CategoryName;
  extensions: string;
}> = [
  {
    name: 'Documents',
    extensions: '.pdf, .doc, .docx, .txt, .rtf, .odt, .xls, .xlsx, .csv, .ppt, .pptx, .md, .epub',
  },
  {
    name: 'Images',
    extensions: '.jpg, .jpeg, .png, .gif, .webp, .svg, .bmp, .ico, .tiff, .heic, .avif',
  },
  {
    name: 'Videos',
    extensions: '.mp4, .mov, .avi, .mkv, .webm, .flv, .wmv, .m4v',
  },
  {
    name: 'Audio',
    extensions: '.mp3, .wav, .flac, .aac, .ogg, .m4a, .wma, .opus',
  },
  {
    name: 'Archives',
    extensions: '.zip, .rar, .7z, .tar, .gz, .bz2, .xz, .tgz',
  },
  {
    name: 'Code',
    extensions: '.py, .js, .ts, .jsx, .tsx, .html, .css, .json, .yaml, .sql, .sh, .go, .rs',
  },
  {
    name: 'Installers',
    extensions: '.exe, .msi, .dmg, .pkg, .deb, .rpm, .apk',
  },
  {
    name: 'Miscellaneous',
    extensions: 'All other extensions and extensionless files',
  },
];

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, exp);
  return `${value >= 10 || exp === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exp]}`;
}

function getCategoryIcon(category: CategoryName) {
  switch (category) {
    case 'Documents':
      return FileText;
    case 'Images':
      return ImageIcon;
    case 'Videos':
      return Film;
    case 'Audio':
      return Music;
    case 'Archives':
      return Archive;
    case 'Code':
      return Code2;
    case 'Installers':
      return Package;
    default:
      return FolderOpen;
  }
}

function extractFilenameFromHeader(disposition: string | null): string {
  if (!disposition) return 'organized_files.zip';
  const match = /filename="?([^"]+)"?/i.exec(disposition);
  return match ? match[1] : 'organized_files.zip';
}

function sanitizeClientFilename(candidate: string, fallback: string): string {
  const cleaned = candidate
    .replace(/[/\\]/g, '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback;
  }
  return cleaned;
}

function applyBulkRenameRule(
  currentName: string,
  options: {
    prefix: string;
    findText: string;
    replaceText: string;
    includeExtension: boolean;
  }
): string {
  const { prefix, findText, replaceText, includeExtension } = options;
  const lastDot = currentName.lastIndexOf('.');
  const hasExtension = lastDot > 0;

  if (!includeExtension && hasExtension) {
    const stem = currentName.slice(0, lastDot);
    const ext = currentName.slice(lastDot);
    let nextStem = findText ? stem.split(findText).join(replaceText) : stem;
    if (prefix) {
      nextStem = `${prefix}${nextStem}`;
    }
    return sanitizeClientFilename(`${nextStem}${ext}`, currentName);
  }

  let nextName = findText ? currentName.split(findText).join(replaceText) : currentName;
  if (prefix) {
    nextName = `${prefix}${nextName}`;
  }
  return sanitizeClientFilename(nextName, currentName);
}

type StatusState =
  | { type: 'idle'; message: '' }
  | { type: 'loading'; message: string }
  | { type: 'error'; message: string }
  | { type: 'success'; message: string };

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [queuedFiles, setQueuedFiles] = useState<QueuedFile[]>([]);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [activeCategory, setActiveCategory] = useState<'All' | CategoryName>('All');
  const [searchQuery, setSearchQuery] = useState('');

  // Bulk rename state
  const [renamePrefix, setRenamePrefix] = useState('');
  const [renameFind, setRenameFind] = useState('');
  const [renameReplace, setRenameReplace] = useState('');
  const [includeExtension, setIncludeExtension] = useState(false);

  const [isDragOver, setIsDragOver] = useState(false);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [status, setStatus] = useState<StatusState>({ type: 'idle', message: '' });

  const requestPreview = useCallback(
    async (queue: QueuedFile[], successBanner?: string) => {
      if (queue.length === 0) {
        setPreview(null);
        setActiveCategory('All');
        setStatus({ type: 'idle', message: '' });
        return;
      }

      setIsPreviewLoading(true);
      setStatus({ type: 'loading', message: 'Categorizing files and checking folder structure...' });

      try {
        const response = await fetch('/api/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: queue.map((item) => ({
              name: item.customName,
              size: item.file.size,
            })),
          }),
        });

        const data = await response.json();
        if (!response.ok) {
          setPreview(null);
          setStatus({
            type: 'error',
            message: data.error || 'Unable to categorize the selected files.',
          });
          return;
        }

        setPreview(data as PreviewResponse);
        if (successBanner) {
          setStatus({ type: 'success', message: successBanner });
        } else {
          setStatus({ type: 'idle', message: '' });
        }
      } catch {
        setPreview(null);
        setStatus({
          type: 'error',
          message: 'Network error while generating preview. Please try again.',
        });
      } finally {
        setIsPreviewLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (
      activeCategory !== 'All' &&
      preview &&
      !preview.categories.some((c) => c.category === activeCategory)
    ) {
      setActiveCategory('All');
    }
  }, [activeCategory, preview]);

  const handleAddFiles = useCallback(
    (incomingList: FileList | null) => {
      if (!incomingList || isZipping) return;
      const incoming = Array.from(incomingList);
      if (incoming.length === 0) return;

      const existingKeys = new Set(
        queuedFiles.map((q) => `${q.file.name}::${q.file.size}::${q.file.lastModified}`)
      );

      const merged = [...queuedFiles];
      let addedCount = 0;

      for (const file of incoming) {
        const key = `${file.name}::${file.size}::${file.lastModified}`;
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          merged.push({
            id: `${key}::${Math.random().toString(36).slice(2, 9)}`,
            file,
            customName: file.name,
            selected: true,
          });
          addedCount += 1;
        }
      }

      if (addedCount === 0) {
        setStatus({
          type: 'error',
          message: 'Those files are already in your queue.',
        });
        return;
      }

      setQueuedFiles(merged);
      void requestPreview(merged);
    },
    [isZipping, queuedFiles, requestPreview]
  );

  const handleRemoveFile = useCallback(
    (indexToRemove: number) => {
      if (isZipping) return;
      const nextQueue = queuedFiles.filter((_, idx) => idx !== indexToRemove);
      setQueuedFiles(nextQueue);
      void requestPreview(nextQueue);
    },
    [isZipping, queuedFiles, requestPreview]
  );

  const handleClearAll = useCallback(() => {
    if (isZipping) return;
    setQueuedFiles([]);
    setPreview(null);
    setActiveCategory('All');
    setSearchQuery('');
    setRenamePrefix('');
    setRenameFind('');
    setRenameReplace('');
    setIncludeExtension(false);
    setStatus({ type: 'idle', message: '' });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, [isZipping]);

  const handleToggleFileSelection = useCallback((index: number) => {
    setQueuedFiles((prev) =>
      prev.map((item, idx) =>
        idx === index ? { ...item, selected: !item.selected } : item
      )
    );
  }, []);

  const filteredItems = useMemo<PreviewFileItem[]>(() => {
    if (!preview) return [];
    const query = searchQuery.trim().toLowerCase();
    return preview.items.filter((item) => {
      const matchesCategory =
        activeCategory === 'All' || item.category === activeCategory;
      const queued = queuedFiles[item.index];
      const originalFileName = queued?.file.name.toLowerCase() ?? '';
      const matchesSearch =
        !query ||
        item.originalName.toLowerCase().includes(query) ||
        originalFileName.includes(query) ||
        item.archivePath.toLowerCase().includes(query) ||
        item.extension.toLowerCase().includes(query);
      return matchesCategory && matchesSearch;
    });
  }, [activeCategory, preview, queuedFiles, searchQuery]);

  const selectedCount = useMemo(
    () => queuedFiles.filter((q) => q.selected).length,
    [queuedFiles]
  );

  const renamedCount = useMemo(
    () => queuedFiles.filter((q) => q.customName !== q.file.name).length,
    [queuedFiles]
  );

  const visibleSelectedCount = useMemo(
    () => filteredItems.filter((item) => queuedFiles[item.index]?.selected).length,
    [filteredItems, queuedFiles]
  );

  const allVisibleSelected =
    filteredItems.length > 0 && visibleSelectedCount === filteredItems.length;

  const handleToggleAllVisible = useCallback(() => {
    if (filteredItems.length === 0) return;
    const visibleIndices = new Set(filteredItems.map((item) => item.index));
    const shouldSelect = !allVisibleSelected;
    setQueuedFiles((prev) =>
      prev.map((item, idx) =>
        visibleIndices.has(idx) ? { ...item, selected: shouldSelect } : item
      )
    );
  }, [allVisibleSelected, filteredItems]);

  const handleSelectAllQueue = useCallback((selected: boolean) => {
    setQueuedFiles((prev) => prev.map((item) => ({ ...item, selected })));
  }, []);

  const handleApplyBulkRename = useCallback(() => {
    if (isZipping || isPreviewLoading) return;

    if (selectedCount === 0) {
      setStatus({
        type: 'error',
        message: 'Select at least one file in the table before applying a bulk rename.',
      });
      return;
    }

    if (!renamePrefix && !renameFind) {
      setStatus({
        type: 'error',
        message: 'Enter a prefix or a search string to rename the selected files.',
      });
      return;
    }

    let changedCount = 0;
    const nextQueue = queuedFiles.map((item) => {
      if (!item.selected) return item;
      const nextName = applyBulkRenameRule(item.customName, {
        prefix: renamePrefix,
        findText: renameFind,
        replaceText: renameReplace,
        includeExtension,
      });
      if (nextName !== item.customName) {
        changedCount += 1;
      }
      return { ...item, customName: nextName };
    });

    if (changedCount === 0) {
      setStatus({
        type: 'error',
        message:
          'No selected filenames matched your rename rule. Check your search text or prefix.',
      });
      return;
    }

    setQueuedFiles(nextQueue);
    void requestPreview(
      nextQueue,
      `Renamed ${changedCount} selected file${changedCount === 1 ? '' : 's'} in the preview.`
    );
  }, [
    includeExtension,
    isPreviewLoading,
    isZipping,
    queuedFiles,
    renameFind,
    renamePrefix,
    renameReplace,
    requestPreview,
    selectedCount,
  ]);

  const handleResetNames = useCallback(() => {
    if (isZipping || isPreviewLoading || renamedCount === 0) return;

    const resetTargets =
      selectedCount > 0 && queuedFiles.some((q) => q.selected && q.customName !== q.file.name)
        ? 'selected'
        : 'all';

    let restoredCount = 0;
    const nextQueue = queuedFiles.map((item) => {
      const shouldReset = resetTargets === 'all' || item.selected;
      if (shouldReset && item.customName !== item.file.name) {
        restoredCount += 1;
        return { ...item, customName: item.file.name };
      }
      return item;
    });

    if (restoredCount === 0) return;

    setQueuedFiles(nextQueue);
    void requestPreview(
      nextQueue,
      `Restored original filename${restoredCount === 1 ? '' : 's'} for ${restoredCount} file${restoredCount === 1 ? '' : 's'}.`
    );
  }, [isPreviewLoading, isZipping, queuedFiles, renamedCount, requestPreview, selectedCount]);

  const handleDownloadZip = useCallback(async () => {
    if (isZipping || isPreviewLoading || queuedFiles.length === 0 || !preview) {
      return;
    }

    setIsZipping(true);
    setStatus({
      type: 'loading',
      message: 'Packaging your organized folders into a ZIP archive...',
    });

    try {
      const formData = new FormData();
      const targetNames: string[] = [];
      for (const item of queuedFiles) {
        formData.append('files', item.file);
        targetNames.push(item.customName);
      }
      formData.append('targetNames', JSON.stringify(targetNames));

      const response = await fetch('/api/organize', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        let errorMessage = 'Failed to create ZIP archive.';
        try {
          const errData = await response.json();
          if (errData?.error) errorMessage = errData.error;
        } catch {
          // Keep default error message
        }
        setStatus({ type: 'error', message: errorMessage });
        return;
      }

      const blob = await response.blob();
      const downloadName = extractFilenameFromHeader(
        response.headers.get('Content-Disposition')
      );

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = downloadName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      setStatus({
        type: 'success',
        message: `Downloaded ${downloadName} containing ${preview.totalFiles} file${preview.totalFiles === 1 ? '' : 's'} across ${preview.categories.length} folder${preview.categories.length === 1 ? '' : 's'}.`,
      });
    } catch {
      setStatus({
        type: 'error',
        message: 'Network error while generating ZIP. Please try again.',
      });
    } finally {
      setIsZipping(false);
    }
  }, [isPreviewLoading, isZipping, preview, queuedFiles]);

  const totalRawBytes = useMemo(
    () => queuedFiles.reduce((acc, q) => acc + q.file.size, 0),
    [queuedFiles]
  );

  const openFilePicker = () => {
    if (!isZipping) {
      fileInputRef.current?.click();
    }
  };

  const canDownload =
    queuedFiles.length > 0 && Boolean(preview) && !isPreviewLoading && !isZipping;
  const canApplyRename =
    selectedCount > 0 &&
    (renamePrefix.length > 0 || renameFind.length > 0) &&
    !isPreviewLoading &&
    !isZipping;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: Brand wordmark — Nav links — 1 primary action */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-[1160px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#workspace"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 rounded"
          >
            Small File Organizer
          </a>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
          >
            <a
              href="#workspace"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Workspace
            </a>
            <a
              href="#preview"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Folder Preview
            </a>
            <a
              href="#formats"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Extension Rules
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={openFilePicker}
              disabled={isZipping}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>Add Files</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1160px] w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-10">
        {/* Intro + Upload Workspace */}
        <section id="workspace" className="space-y-6">
          <div className="max-w-2xl space-y-2">
            <h1 className="text-[clamp(1.75rem,3vw,2.4rem)] font-bold tracking-tight text-slate-900 [text-wrap:balance]">
              Organize messy downloads into clean folders
            </h1>
            <p className="text-base text-slate-600 leading-relaxed">
              Select or drop multiple files to sort them automatically by extension, inspect
              and bulk-rename items in the preview, and download one structured ZIP archive.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                handleAddFiles(e.target.files);
                e.target.value = '';
              }}
            />

            {/* Drop Zone */}
            <div
              role="button"
              tabIndex={0}
              aria-label="Drop files here or press Enter to choose files"
              onClick={openFilePicker}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openFilePicker();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (!isZipping) setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                if (!isZipping && e.dataTransfer?.files) {
                  handleAddFiles(e.dataTransfer.files);
                }
              }}
              className={`border-2 border-dashed rounded-xl px-6 py-10 text-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                isDragOver
                  ? 'border-blue-600 bg-blue-50/70'
                  : 'border-slate-300 bg-slate-50/60 hover:border-slate-400 hover:bg-slate-50'
              }`}
            >
              <div className="mx-auto w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center mb-3 text-slate-700">
                <Upload className="w-5 h-5" aria-hidden="true" />
              </div>
              <p className="text-base font-semibold text-slate-900">
                Drag and drop files here, or click to browse
              </p>
              <p className="mt-1.5 text-sm text-slate-500 font-mono tabular-nums">
                Up to {MAX_FILES} files · {Math.floor(MAX_TOTAL_BYTES / (1024 * 1024))} MB total
                batch limit
              </p>
            </div>

            {/* Status Banner */}
            {status.type !== 'idle' && (
              <div
                role="status"
                aria-live="polite"
                className={`flex items-start gap-3 px-4 py-3 rounded-lg border text-sm font-medium ${
                  status.type === 'error'
                    ? 'bg-red-50 border-red-200 text-red-800'
                    : status.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-blue-50 border-blue-200 text-blue-800'
                }`}
              >
                {status.type === 'error' ? (
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                ) : status.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Loader2 className="w-4 h-4 mt-0.5 shrink-0 animate-spin" aria-hidden="true" />
                )}
                <span>{status.message}</span>
              </div>
            )}

            {/* Action & Metrics Toolbar */}
            {queuedFiles.length > 0 && (
              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600 tabular-nums">
                  <span>
                    <strong className="font-semibold text-slate-900">
                      {preview?.totalFiles ?? queuedFiles.length}
                    </strong>{' '}
                    {queuedFiles.length === 1 ? 'file' : 'files'} queued
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="font-mono text-slate-800">
                    {formatBytes(preview?.totalBytes ?? totalRawBytes)}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span>
                    <strong className="font-semibold text-slate-900">
                      {preview?.categories.length ?? 0}
                    </strong>{' '}
                    target {preview?.categories.length === 1 ? 'folder' : 'folders'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleClearAll}
                    disabled={isZipping}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                    <span>Clear All</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadZip}
                    disabled={!canDownload}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2 min-h-[40px] text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                  >
                    {isZipping ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>
                      {isZipping ? 'Building ZIP...' : 'Download Organized ZIP'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Categorized Preview Section */}
        <section id="preview" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900">
                Organized Folder Preview
              </h2>
              <p className="text-sm text-slate-600 mt-0.5">
                Inspect target folders, bulk-rename selected files, and verify final paths
                before generating your ZIP.
              </p>
            </div>
          </div>

          {!preview && !isPreviewLoading ? (
            <div className="bg-white border border-slate-200 rounded-xl px-6 py-12 text-center space-y-3">
              <div className="mx-auto w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center text-slate-500">
                <FolderOpen className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-900">No files queued yet</p>
                <p className="text-sm text-slate-500 max-w-md mx-auto">
                  Add files above to preview how they will be grouped into Documents, Images,
                  Videos, Audio, Archives, Code, Installers, and Miscellaneous folders.
                </p>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={openFilePicker}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[40px] text-sm font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  <Upload className="w-4 h-4" aria-hidden="true" />
                  <span>Select Files to Preview</span>
                </button>
              </div>
            </div>
          ) : isPreviewLoading && !preview ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <div className="h-5 w-48 bg-slate-100 rounded animate-pulse" />
              <div className="h-10 w-full bg-slate-100 rounded animate-pulse" />
              <div className="h-10 w-full bg-slate-100 rounded animate-pulse" />
              <div className="h-10 w-full bg-slate-100 rounded animate-pulse" />
            </div>
          ) : preview ? (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {/* Target Folder Summary Grid */}
              <div className="p-5 border-b border-slate-200 bg-slate-50/50">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {preview.categories.map((cat) => {
                    const Icon = getCategoryIcon(cat.category);
                    const isSelected = activeCategory === cat.category;
                    return (
                      <button
                        key={cat.category}
                        type="button"
                        onClick={() =>
                          setActiveCategory(isSelected ? 'All' : cat.category)
                        }
                        className={`text-left px-3.5 py-3 rounded-lg border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                          isSelected
                            ? 'bg-blue-50 border-blue-300 text-slate-900'
                            : 'bg-white border-slate-200 hover:border-slate-300 text-slate-900'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold truncate">
                            {cat.category}/
                          </span>
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isSelected ? 'text-blue-600' : 'text-slate-400'
                            }`}
                            aria-hidden="true"
                          />
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 tabular-nums">
                          <span>
                            {cat.count} {cat.count === 1 ? 'file' : 'files'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{formatBytes(cat.bytes)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Bulk Rename Toolbar */}
              <div className="px-5 py-4 border-b border-slate-200 bg-white space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <Tag className="w-4 h-4 text-slate-500" aria-hidden="true" />
                      <span>Bulk Rename Selected Files</span>
                    </span>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span className="text-xs text-slate-600 tabular-nums">
                      {selectedCount} of {queuedFiles.length} selected
                    </span>
                    {renamedCount > 0 && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-xs font-medium text-blue-700 tabular-nums">
                          {renamedCount} renamed
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => handleSelectAllQueue(true)}
                      disabled={selectedCount === queuedFiles.length || isZipping}
                      className="text-slate-600 hover:text-slate-900 hover:underline disabled:opacity-40 disabled:no-underline transition-colors whitespace-nowrap"
                    >
                      Select All
                    </button>
                    <span aria-hidden="true" className="text-slate-300">
                      /
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSelectAllQueue(false)}
                      disabled={selectedCount === 0 || isZipping}
                      className="text-slate-600 hover:text-slate-900 hover:underline disabled:opacity-40 disabled:no-underline transition-colors whitespace-nowrap"
                    >
                      Deselect All
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
                  <div className="lg:col-span-3 space-y-1">
                    <label
                      htmlFor="rename-prefix"
                      className="block text-xs font-medium text-slate-600"
                    >
                      Add Prefix
                    </label>
                    <input
                      id="rename-prefix"
                      type="text"
                      value={renamePrefix}
                      onChange={(e) => setRenamePrefix(e.target.value)}
                      placeholder="e.g. 2026_"
                      disabled={isZipping}
                      className="w-full px-3 py-1.5 min-h-[38px] text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="lg:col-span-3 space-y-1">
                    <label
                      htmlFor="rename-find"
                      className="block text-xs font-medium text-slate-600"
                    >
                      Find Text
                    </label>
                    <input
                      id="rename-find"
                      type="text"
                      value={renameFind}
                      onChange={(e) => setRenameFind(e.target.value)}
                      placeholder="e.g. draft"
                      disabled={isZipping}
                      className="w-full px-3 py-1.5 min-h-[38px] text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="lg:col-span-3 space-y-1">
                    <label
                      htmlFor="rename-replace"
                      className="block text-xs font-medium text-slate-600"
                    >
                      Replace With
                    </label>
                    <input
                      id="rename-replace"
                      type="text"
                      value={renameReplace}
                      onChange={(e) => setRenameReplace(e.target.value)}
                      placeholder="e.g. final"
                      disabled={isZipping}
                      className="w-full px-3 py-1.5 min-h-[38px] text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="lg:col-span-3 flex flex-wrap sm:flex-nowrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleApplyBulkRename}
                      disabled={!canApplyRename}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[38px] text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 tabular-nums"
                    >
                      <span>Apply ({selectedCount})</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleResetNames}
                      disabled={renamedCount === 0 || isPreviewLoading || isZipping}
                      title="Restore original filenames"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[38px] text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Reset</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeExtension}
                      onChange={(e) => setIncludeExtension(e.target.checked)}
                      disabled={isZipping}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>Include file extension when matching search text</span>
                  </label>

                  <span className="text-xs text-slate-500">
                    Extensions stay preserved by default so folder categorization remains intact.
                  </span>
                </div>
              </div>

              {/* Filter & Search Bar */}
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Filter preview by folder"
                  className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeCategory === 'All'}
                    onClick={() => setActiveCategory('All')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      activeCategory === 'All'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All ({preview.totalFiles})
                  </button>
                  {preview.categories.map((cat) => (
                    <button
                      key={cat.category}
                      type="button"
                      role="tab"
                      aria-selected={activeCategory === cat.category}
                      onClick={() => setActiveCategory(cat.category)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        activeCategory === cat.category
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {cat.category} ({cat.count})
                    </button>
                  ))}
                </div>

                <div className="relative w-full md:w-64 shrink-0">
                  <Search
                    className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter by filename or extension..."
                    aria-label="Filter files by filename or extension"
                    className="w-full pl-9 pr-3 py-1.5 min-h-[38px] text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {/* File Table */}
              {filteredItems.length === 0 ? (
                <div className="px-6 py-10 text-center text-sm text-slate-500">
                  No files match your current filter.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                        <th className="py-2.5 pl-5 pr-2 w-10">
                          <input
                            type="checkbox"
                            checked={allVisibleSelected}
                            onChange={handleToggleAllVisible}
                            disabled={isZipping}
                            aria-label="Select or deselect all visible files"
                            className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 align-middle cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-3">File Name</th>
                        <th className="py-2.5 px-3">Extension</th>
                        <th className="py-2.5 px-3">Destination Path in ZIP</th>
                        <th className="py-2.5 px-3 text-right">Size</th>
                        <th className="py-2.5 pl-3 pr-5 text-right">
                          <span className="sr-only">Remove</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredItems.map((item) => {
                        const queued = queuedFiles[item.index];
                        const isChecked = queued?.selected ?? false;
                        const wasCustomRenamed =
                          queued && queued.customName !== queued.file.name;

                        return (
                          <tr
                            key={`${queued?.id ?? item.index}-${item.archivePath}`}
                            className={`transition-colors ${
                              isChecked ? 'bg-blue-50/25 hover:bg-blue-50/40' : 'hover:bg-slate-50/80'
                            }`}
                          >
                            <td className="py-2.5 pl-5 pr-2 align-middle">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => handleToggleFileSelection(item.index)}
                                disabled={isZipping}
                                aria-label={`Select ${item.originalName}`}
                                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 align-middle cursor-pointer"
                              />
                            </td>
                            <td className="py-2.5 px-3 max-w-[260px]">
                              <div
                                className="font-medium text-slate-900 truncate"
                                title={item.originalName}
                              >
                                {item.originalName}
                              </div>
                              {wasCustomRenamed && (
                                <div
                                  className="text-xs text-slate-500 truncate"
                                  title={`Original: ${queued.file.name}`}
                                >
                                  Original: {queued.file.name}
                                </div>
                              )}
                              {item.wasRenamed && (
                                <div className="text-xs text-amber-700">
                                  Auto-numbered to avoid name collision
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                              {item.extension}
                            </td>
                            <td
                              className="py-2.5 px-3 font-mono text-xs text-slate-700 max-w-[320px] truncate"
                              title={item.archivePath}
                            >
                              {item.archivePath}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                              {formatBytes(item.size)}
                            </td>
                            <td className="py-2 pl-3 pr-4 text-right">
                              <button
                                type="button"
                                onClick={() => handleRemoveFile(item.index)}
                                disabled={isZipping}
                                aria-label={`Remove ${item.originalName}`}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 transition-colors"
                              >
                                <X className="w-4 h-4" aria-hidden="true" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}
        </section>

        {/* Supported Categories Reference */}
        <section id="formats" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900">
                Extension Rules
              </h2>
              <p className="text-sm text-slate-600 mt-0.5">
                Every uploaded file is routed into one of these 8 top-level folders inside the
                downloaded archive.
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl divide-y sm:divide-y-0 sm:grid sm:grid-cols-2 lg:grid-cols-4">
            {CATEGORY_CATALOG.map((cat, idx) => {
              const Icon = getCategoryIcon(cat.name);
              const borderClasses = [
                idx < 4 ? 'lg:border-b lg:border-slate-200' : '',
                idx % 4 !== 3 ? 'lg:border-r lg:border-slate-200' : '',
                idx < 6 ? 'sm:border-b lg:border-b-0 sm:border-slate-200' : '',
                idx % 2 === 0 ? 'sm:border-r lg:border-r-0 sm:border-slate-200' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <div key={cat.name} className={`p-4 sm:p-5 space-y-2 ${borderClasses}`}>
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Icon className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                    <span>{cat.name}/</span>
                  </div>
                  <p className="text-xs font-mono text-slate-500 leading-relaxed">
                    {cat.extensions}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white mt-auto">
        <div className="max-w-[1160px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <HardDrive className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>
              In-memory processing only — files are packaged directly into your ZIP download and
              never stored permanently on the server.
            </span>
          </div>
          <span className="font-mono tabular-nums whitespace-nowrap">
            Max {MAX_FILES} files · {Math.floor(MAX_TOTAL_BYTES / (1024 * 1024))} MB
          </span>
        </div>
      </footer>
    </div>
  );
}
