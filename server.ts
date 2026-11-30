import express, { type NextFunction, type Request, type Response } from 'express';
import JSZip from 'jszip';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import type { CategoryName, CategorySummary, PreviewFileItem } from './src/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_FILES = 100;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024; // 50 MB total batch limit

const CATEGORY_EXTENSIONS: Record<Exclude<CategoryName, 'Miscellaneous'>, Set<string>> = {
  Documents: new Set([
    '.pdf', '.doc', '.docx', '.txt', '.rtf', '.odt',
    '.xls', '.xlsx', '.csv', '.ppt', '.pptx', '.md', '.epub',
  ]),
  Images: new Set([
    '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg',
    '.bmp', '.ico', '.tiff', '.tif', '.heic', '.avif',
  ]),
  Videos: new Set([
    '.mp4', '.mov', '.avi', '.mkv', '.webm', '.flv', '.wmv', '.m4v',
  ]),
  Audio: new Set([
    '.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a', '.wma', '.opus',
  ]),
  Archives: new Set([
    '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.tgz',
  ]),
  Code: new Set([
    '.py', '.js', '.ts', '.jsx', '.tsx', '.html', '.css', '.json',
    '.xml', '.yaml', '.yml', '.sql', '.sh', '.java', '.c', '.cpp',
    '.go', '.rs', '.php', '.rb',
  ]),
  Installers: new Set([
    '.exe', '.msi', '.dmg', '.pkg', '.deb', '.rpm', '.apk',
  ]),
};

const EXT_TO_CATEGORY = new Map<string, CategoryName>();
for (const [category, extensions] of Object.entries(CATEGORY_EXTENSIONS)) {
  for (const ext of extensions) {
    EXT_TO_CATEGORY.set(ext, category as CategoryName);
  }
}

const STORED_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif',
  '.mp4', '.mov', '.mkv', '.webm', '.m4v',
  '.mp3', '.aac', '.ogg', '.m4a', '.opus',
  '.zip', '.rar', '.7z', '.gz', '.bz2', '.xz', '.tgz',
]);

const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/g;

function sanitizeFilename(rawName: unknown): string {
  if (typeof rawName !== 'string') {
    return 'unnamed_file';
  }
  const normalized = rawName.replace(/\\/g, '/').split('/').pop() ?? '';
  const cleaned = normalized.replace(CONTROL_CHARS_RE, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'unnamed_file';
  }
  if (cleaned.length > 200) {
    const ext = path.posix.extname(cleaned);
    const stem = cleaned.slice(0, Math.max(1, 200 - ext.length));
    return `${stem}${ext}`;
  }
  return cleaned;
}

function getCategory(filename: string): CategoryName {
  const ext = path.posix.extname(filename).toLowerCase();
  return EXT_TO_CATEGORY.get(ext) ?? 'Miscellaneous';
}

class ValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

interface FileEntryInput {
  name: unknown;
  size: unknown;
}

function buildOrganizedPlan(fileEntries: FileEntryInput[]): {
  items: PreviewFileItem[];
  categories: CategorySummary[];
  totalBytes: number;
} {
  if (!Array.isArray(fileEntries) || fileEntries.length === 0) {
    throw new ValidationError('Please select at least one file to organize.', 400);
  }

  if (fileEntries.length > MAX_FILES) {
    throw new ValidationError(`Too many files. Maximum allowed per batch is ${MAX_FILES}.`, 400);
  }

  let totalBytes = 0;
  const seenPaths = new Set<string>();
  const items: PreviewFileItem[] = [];
  const categoryStats = new Map<CategoryName, CategorySummary>();

  for (let idx = 0; idx < fileEntries.length; idx++) {
    const entry = fileEntries[idx];
    const size = entry?.size;

    if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) {
      throw new ValidationError(
        `Invalid file size reported for file #${idx + 1}.`,
        400
      );
    }

    totalBytes += size;
    if (totalBytes > MAX_TOTAL_BYTES) {
      const maxMb = Math.floor(MAX_TOTAL_BYTES / (1024 * 1024));
      throw new ValidationError(`Total file size exceeds the ${maxMb} MB limit.`, 413);
    }

    const safeName = sanitizeFilename(entry?.name);
    const category = getCategory(safeName);
    const suffix = path.posix.extname(safeName);
    const stem = suffix ? safeName.slice(0, -suffix.length) || 'file' : safeName;

    let candidate = `${category}/${safeName}`;
    let counter = 1;
    let wasRenamed = false;

    while (seenPaths.has(candidate.toLowerCase())) {
      candidate = `${category}/${stem} (${counter})${suffix}`;
      counter += 1;
      wasRenamed = true;
    }

    seenPaths.add(candidate.toLowerCase());

    items.push({
      index: idx,
      originalName: safeName,
      extension: suffix ? suffix.toLowerCase() : '(none)',
      category,
      archivePath: candidate,
      wasRenamed,
      size,
    });

    const existing = categoryStats.get(category);
    if (existing) {
      existing.count += 1;
      existing.bytes += size;
    } else {
      categoryStats.set(category, { category, count: 1, bytes: size });
    }
  }

  const categories = Array.from(categoryStats.values()).sort((a, b) => {
    if (a.category === 'Miscellaneous') return 1;
    if (b.category === 'Miscellaneous') return -1;
    return a.category.localeCompare(b.category);
  });

  return { items, categories, totalBytes };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: MAX_FILES,
    fileSize: MAX_TOTAL_BYTES,
  },
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  app.post('/api/preview', (req: Request, res: Response) => {
    const files = req.body?.files;
    if (!Array.isArray(files)) {
      res.status(400).json({ error: 'Invalid request payload. Expected a list of files.' });
      return;
    }

    try {
      const plan = buildOrganizedPlan(files);
      res.json({
        items: plan.items,
        categories: plan.categories,
        totalFiles: plan.items.length,
        totalBytes: plan.totalBytes,
        limits: {
          maxFiles: MAX_FILES,
          maxTotalBytes: MAX_TOTAL_BYTES,
        },
      });
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Unable to categorize the selected files.' });
    }
  });

  app.post('/api/organize', upload.array('files', MAX_FILES), async (req: Request, res: Response) => {
    const uploadedFiles = (req.files as Express.Multer.File[] | undefined) ?? [];

    if (uploadedFiles.length === 0) {
      res.status(400).json({ error: 'No files were uploaded.' });
      return;
    }

    let parsedTargetNames: unknown[] | null = null;
    if (typeof req.body?.targetNames === 'string') {
      try {
        const candidate = JSON.parse(req.body.targetNames);
        if (!Array.isArray(candidate) || candidate.length !== uploadedFiles.length) {
          res.status(400).json({ error: 'Invalid target filenames list.' });
          return;
        }
        parsedTargetNames = candidate;
      } catch {
        res.status(400).json({ error: 'Invalid target filenames format.' });
        return;
      }
    }

    let runningBytes = 0;
    const entries: FileEntryInput[] = [];
    for (let i = 0; i < uploadedFiles.length; i++) {
      const file = uploadedFiles[i];
      runningBytes += file.buffer.length;
      if (runningBytes > MAX_TOTAL_BYTES) {
        const maxMb = Math.floor(MAX_TOTAL_BYTES / (1024 * 1024));
        res.status(413).json({ error: `Total upload size exceeds the ${maxMb} MB limit.` });
        return;
      }
      const targetName =
        parsedTargetNames && typeof parsedTargetNames[i] === 'string'
          ? parsedTargetNames[i]
          : file.originalname;
      entries.push({
        name: targetName,
        size: file.buffer.length,
      });
    }

    try {
      const plan = buildOrganizedPlan(entries);
      const zip = new JSZip();

      for (let i = 0; i < plan.items.length; i++) {
        const item = plan.items[i];
        const fileBuffer = uploadedFiles[i].buffer;
        const ext = path.posix.extname(item.originalName).toLowerCase();
        const compression = STORED_EXTENSIONS.has(ext) ? 'STORE' : 'DEFLATE';

        zip.file(item.archivePath, fileBuffer, {
          compression,
          compressionOptions: compression === 'DEFLATE' ? { level: 6 } : undefined,
        });
      }

      const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '_');
      const downloadName = `organized_files_${stamp}.zip`;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      res.setHeader('X-Organized-Count', String(plan.items.length));
      res.send(zipBuffer);
    } catch (err) {
      if (err instanceof ValidationError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to create organized ZIP archive.' });
    }
  });

  // Multer & payload error handler
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      const maxMb = Math.floor(MAX_TOTAL_BYTES / (1024 * 1024));
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: `A file exceeds the ${maxMb} MB total upload limit.` });
        return;
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        res.status(400).json({ error: `Too many files. Maximum allowed per batch is ${MAX_FILES}.` });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Small File Organizer running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
