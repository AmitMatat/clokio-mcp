/**
 * Attachment handling: everything that turns the raw bytes of a Clokio
 * attachment into something an agent can actually use - save it to disk, read a
 * PDF's text, list a ZIP's entries, or hand an image to the model.
 *
 * The bytes themselves come from client.ts (requestRawBytes), which owns the
 * credential and redirect handling. This module never fetches; it only decides
 * what to DO with what it was given.
 */

import {
  appUrlOf,
  assertLocalFiles,
  ClokioApiError,
  ClokioConfig,
  HTTP_DOWNLOAD_MAX_BYTES,
  looksLikeText,
  RawBytes,
  requestRawBytes,
  seg,
  transportOf,
} from './client.js';
import { mcpContent, McpContentResult } from './tools/helpers.js';
import { wrapInline, wrapUntrusted } from './untrusted.js';

/**
 * How much decoded text (PDF or text file) we return inline before truncating.
 * Same reasoning as the text cap in requestRaw: a 5 MB PDF of logs would bury
 * the conversation. The caller can always pass save_path for the whole file.
 */
const TEXT_INLINE_LIMIT = 100_000;

/**
 * How large an image we are willing to hand to the model as base64. Images ride
 * in the context as tokens; a 20 MB screenshot is both unusable and ruinous.
 * Over this, we describe it and point at save_path.
 */
const IMAGE_INLINE_LIMIT = 4 * 1024 * 1024; // 4 MB

/**
 * HTTP mode: a PDF larger than this is not handed to pdfjs. Parsing holds the
 * whole document and its pages in memory on a server shared by every user;
 * the person opens a large PDF in Clokio instead. stdio has no limit.
 */
export const HTTP_PDF_EXTRACT_MAX_BYTES = 10 * 1024 * 1024;

/** What renderDownload needs beyond the bytes: the download's own extras and where to open the file. */
type DownloadExtras = { tooLarge?: RawBytes['tooLarge']; openUrl?: string };

/** "Open it in Clokio: <url>" when a link is known, else the plain request. */
function openInClokio(openUrl: string | undefined): string {
  return openUrl ? `Open it in Clokio: ${openUrl}` : 'Ask the person to open it in Clokio.';
}

function extensionOf(fileName: string | undefined): string {
  return (fileName ?? '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
}

async function sha256Hex(buffer: Buffer): Promise<string> {
  // Dynamic import, not require(): this is an ES module.
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(buffer).digest('hex');
}

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
};

function imageMimeFor(contentType: string, fileName?: string): string | null {
  if (contentType.startsWith('image/')) return contentType.split(';')[0].trim();
  const ext = extensionOf(fileName);
  return IMAGE_MIME[ext] ?? null;
}

/**
 * Extract text from a PDF buffer, page by page, with pdfjs-dist (Mozilla's
 * maintained PDF engine). Loaded lazily so a session that never reads a PDF
 * pays nothing for it, and wrapped by the caller so a parse failure (encrypted
 * or image-only PDF) degrades to a clear message rather than crashing the tool.
 *
 * The `legacy` build is used deliberately: it is the CommonJS/Node-targeted bundle
 * that runs without a browser Worker. `pdf-parse` was tried first and REJECTED -
 * version 1.1.x fails "bad XRef entry" on valid PDFs (reproduced against a
 * reportlab PDF and a macOS system PDF), so it would have failed on real
 * attachments in production while passing a naive smoke test.
 */
async function extractPdfText(
  buffer: Buffer
): Promise<{ text: string; pages: number }> {
  // @ts-ignore - the legacy build has no bundled types; its runtime shape is used.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(buffer);
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false }).promise;

  // destroy() in finally: a throw from getPage/getTextContent on a malformed PDF
  // is caught by the caller for the user message, but WITHOUT this the pdfjs
  // document and its worker would leak for the life of the process, and a run of
  // failing PDFs would pile them up.
  try {
    const parts: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      parts.push(content.items.map((i: any) => (typeof i.str === 'string' ? i.str : '')).join(' '));
    }
    return { text: parts.join('\n\n'), pages: doc.numPages };
  } finally {
    await doc.destroy();
  }
}

/**
 * A "Pass save_path ..." sentence, with its leading space, over stdio; empty
 * in HTTP mode, where save_path does not exist (the remote connector has no
 * local disk, and registerTool removed the parameter).
 */
function saveHint(config: ClokioConfig, sentence: string): string {
  return transportOf(config) === 'stdio' ? ` ${sentence}` : '';
}

function capText(config: ClokioConfig, text: string): { body: string; truncated: boolean } {
  if (text.length <= TEXT_INLINE_LIMIT) return { body: text, truncated: false };
  return {
    body:
      text.slice(0, TEXT_INLINE_LIMIT) +
      `\n\n[...truncated. ${(text.length - TEXT_INLINE_LIMIT).toLocaleString()} more characters not shown.` +
      saveHint(config, 'Pass save_path to write the whole file to disk.') +
      ']',
    truncated: true,
  };
}

/**
 * List a ZIP's entries by reading its End Of Central Directory record and the
 * Central Directory, with no third-party library and WITHOUT inflating any
 * entry. This is a read of the archive's table of contents only - names, sizes
 * and modification dates - which is exactly what the spec asks for.
 *
 * Format: PKZIP APPNOTE. EOCD signature 0x06054b50 sits near the end (it may be
 * followed by up to 65,535 bytes of comment, so we scan backwards for it).
 * Each central-directory header is signature 0x02014b50 followed by fixed
 * fields, then variable name/extra/comment lengths.
 */
export function listZipEntries(
  buffer: Buffer
): Array<{ name: string; size: number; compressed_size: number; modified: string | null }> {
  const EOCD_SIG = 0x06054b50;
  const CEN_SIG = 0x02014b50;
  const ZIP64_EOCD_LOCATOR_SIG = 0x07064b50;

  // Find EOCD by scanning back from the end for its signature. This is how every
  // ZIP reader locates it (the record has no fixed position - it may be followed
  // by up to 64 KB of comment), so a signature embedded in a comment or in stored
  // data could in principle false-match. We accept that: it is the standard
  // approach, the listing is advisory (names/sizes, never extraction), and a
  // misread yields a clear "not a readable ZIP" rather than a wrong file. 22
  // bytes is the minimum EOCD size.
  let eocd = -1;
  const minEocd = 22;
  const scanStart = Math.max(0, buffer.length - (minEocd + 0xffff));
  for (let i = buffer.length - minEocd; i >= scanStart; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new ClokioApiError(0, 'Not a readable ZIP (no end-of-central-directory record found).');
  }

  let entryCount = buffer.readUInt16LE(eocd + 10);
  let cdOffset = buffer.readUInt32LE(eocd + 16);

  // ZIP64: a 0xffff count or 0xffffffff offset means the real values live in the
  // ZIP64 EOCD, located via the ZIP64 EOCD locator just before the EOCD.
  if ((entryCount === 0xffff || cdOffset === 0xffffffff) && eocd - 20 >= 0) {
    const locator = eocd - 20;
    if (buffer.readUInt32LE(locator) === ZIP64_EOCD_LOCATOR_SIG) {
      const z64 = Number(buffer.readBigUInt64LE(locator + 8));
      if (buffer.readUInt32LE(z64) === 0x06064b50) {
        entryCount = Number(buffer.readBigUInt64LE(z64 + 32));
        cdOffset = Number(buffer.readBigUInt64LE(z64 + 48));
      }
    }
  }

  const entries: Array<{ name: string; size: number; compressed_size: number; modified: string | null }> = [];
  let p = cdOffset;
  for (let n = 0; n < entryCount && p + 46 <= buffer.length; n++) {
    if (buffer.readUInt32LE(p) !== CEN_SIG) break;
    const compressedSize = buffer.readUInt32LE(p + 20);
    const uncompressedSize = buffer.readUInt32LE(p + 24);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const dosTime = buffer.readUInt16LE(p + 12);
    const dosDate = buffer.readUInt16LE(p + 14);
    const name = buffer.toString('utf8', p + 46, p + 46 + nameLen);

    entries.push({
      name,
      size: uncompressedSize,
      compressed_size: compressedSize,
      modified: dosDateToIso(dosDate, dosTime),
    });

    p += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

/** Decode a DOS date+time pair (ZIP's native stamp) into an ISO-ish string. */
function dosDateToIso(dosDate: number, dosTime: number): string | null {
  if (dosDate === 0) return null;
  const day = dosDate & 0x1f;
  const month = (dosDate >> 5) & 0x0f;
  const year = ((dosDate >> 9) & 0x7f) + 1980;
  const second = (dosTime & 0x1f) * 2;
  const minute = (dosTime >> 5) & 0x3f;
  const hour = (dosTime >> 11) & 0x1f;
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}:${pad(second)}`;
}

/**
 * Write a buffer to an absolute-or-relative path, creating parent directories.
 * Refuses to overwrite unless told to. Returns the resolved absolute path.
 * In HTTP mode (the remote connector) it refuses before touching the disk:
 * the "local" disk there is the server's, never the person's.
 */
export async function saveBuffer(
  config: ClokioConfig,
  buffer: Buffer,
  savePath: string,
  overwrite: boolean
): Promise<string> {
  assertLocalFiles(config);
  const { mkdir, writeFile, access } = await import('node:fs/promises');
  const { dirname, resolve } = await import('node:path');
  const abs = resolve(savePath);

  if (!overwrite) {
    let exists = true;
    try {
      await access(abs);
    } catch {
      exists = false;
    }
    if (exists) {
      throw new ClokioApiError(
        0,
        `Refusing to overwrite an existing file at ${abs}. Pass overwrite: true to replace it.`
      );
    }
  }

  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, buffer);
  return abs;
}

export interface SavedFile {
  saved_to: string;
  file_name: string | undefined;
  mime_type: string;
  file_size: number;
  sha256: string;
}

/**
 * Download one attachment and either save it, or return its content in the most
 * usable form for its type:
 *   - save_path set  -> write to disk, return {saved_to, sha256, ...}
 *   - text-like      -> the decoded text (capped)
 *   - PDF            -> extracted text + page count (capped)
 *   - ZIP            -> the entry list
 *   - image          -> the image itself, as MCP image content
 *   - anything else  -> a type+size description, as today
 */
export async function downloadAttachment(
  config: ClokioConfig,
  taskId: number,
  attachmentId: number,
  opts: { fileName?: string; savePath?: string; overwrite?: boolean }
): Promise<unknown> {
  const { buffer, contentType, tooLarge } = await requestRawBytes(
    config,
    `/tasks/${taskId}/attachments/${attachmentId}`
  );
  return renderDownload(config, buffer, contentType, { ...opts, tooLarge, openUrl: `${appUrlOf(config)}/tasks/${seg(taskId)}/view` });
}

/**
 * Download one Docs attachment
 * (GET /api/v1/docs/{id}/attachments/download?path=...) and hand it to
 * the same renderer as a task attachment: save to disk, or PDF text / ZIP
 * entries / image / text inline. `path` is the storage path the attachment
 * listing returned; it travels as a QUERY value (URL-encoded by
 * URLSearchParams), never as path segments, and the API 404s any path that is
 * not one of this document's own uploads.
 */
export async function downloadDocAttachment(
  config: ClokioConfig,
  docId: number,
  storagePath: string,
  opts: { fileName?: string; savePath?: string; overwrite?: boolean }
): Promise<unknown> {
  const { buffer, contentType, fileName, tooLarge } = await requestRawBytes(
    config,
    `/docs/${docId}/attachments/download`,
    { path: storagePath }
  );
  // The type-detection hint: the caller's name, else what the response
  // declared, else the last segment of the storage path.
  const hint = opts.fileName ?? fileName ?? storagePath.split('/').pop();
  return renderDownload(config, buffer, contentType, {
    ...opts,
    fileName: hint,
    tooLarge,
    openUrl: `${appUrlOf(config)}/docs/${seg(docId)}/page`,
  });
}

/**
 * A file name reduced to a TYPE HINT (N16): `attachment.<ext>` when it ends in
 * a plain extension, else nothing. A ticket's file names are chosen by
 * customers; the hint drives type detection only and never reaches a path or
 * the tool's output.
 */
export function typeHintOnly(name: string | undefined): string | undefined {
  const ext = (name ?? '').toLowerCase().match(/\.([a-z0-9]{1,10})$/)?.[1];
  return ext ? `attachment.${ext}` : undefined;
}

/**
 * The one download for a customer's file (a ticket message's or a CRM file):
 * the bytes, or a 302 that requestRawBytes follows WITHOUT the key, then the
 * shared renderer. A customer's file is the customer's content, so its text,
 * PDF text and ZIP entry names come back inside the untrusted wrapper; the
 * file name is a type hint only (N16) and save_path is the caller's own path.
 */
async function downloadCustomerFile(
  config: ClokioConfig,
  path: string,
  opts: { fileName?: string; savePath?: string; overwrite?: boolean },
  openUrl?: string
): Promise<unknown> {
  const { buffer, contentType, fileName, tooLarge } = await requestRawBytes(config, path);
  return renderDownload(config, buffer, contentType, {
    tooLarge,
    openUrl,
    savePath: opts.savePath,
    overwrite: opts.overwrite,
    fileName: typeHintOnly(opts.fileName ?? fileName),
    wrap: true,
  });
}

/** Download one file of a ticket message (GET /api/v1/tickets/{id}/attachments/{attachmentId}). */
export async function downloadTicketAttachment(
  config: ClokioConfig,
  ticketId: number,
  attachmentId: number,
  opts: { fileName?: string; savePath?: string; overwrite?: boolean }
): Promise<unknown> {
  return downloadCustomerFile(
    config,
    `/tickets/${seg(ticketId)}/attachments/${seg(attachmentId)}`,
    opts,
    `${appUrlOf(config)}/tickets/${seg(ticketId)}`
  );
}

/** Download one CRM file (GET /api/v1/crm/files/{id}). */
export async function downloadCrmFile(
  config: ClokioConfig,
  fileId: number,
  opts: { fileName?: string; savePath?: string; overwrite?: boolean }
): Promise<unknown> {
  return downloadCustomerFile(config, `/crm/files/${seg(fileId)}`, opts);
}

/** Download one file of a client form (GET /api/v1/forms/instances/{id}/files/{fileId}); a customer's file, so wrapped. */
export async function downloadFormFile(
  config: ClokioConfig,
  instanceId: number,
  fileId: number,
  opts: { fileName?: string; savePath?: string; overwrite?: boolean }
): Promise<unknown> {
  return downloadCustomerFile(config, `/forms/instances/${seg(instanceId)}/files/${seg(fileId)}`, opts);
}

/** Save the client's hour bank report, a PDF Clokio made (GET /api/v1/projects/{id}/hour-bank/report). */
export async function downloadHourBankReport(
  config: ClokioConfig,
  projectId: number,
  query: { package_id?: number; tag?: string; names?: number },
  opts: { savePath: string; overwrite?: boolean }
): Promise<unknown> {
  const { buffer, contentType, fileName, tooLarge } = await requestRawBytes(
    config,
    `/projects/${seg(projectId)}/hour-bank/report`,
    query
  );
  return renderDownload(config, buffer, contentType, { ...opts, fileName, tooLarge });
}

/**
 * A quote's document as a PDF (GET /api/v1/quotes/{id}/pdf). The document
 * holds text staff and the customer wrote (names, section text, a signer's
 * typed name), so inline text comes back inside the untrusted wrapper.
 */
export async function downloadQuotePdf(
  config: ClokioConfig,
  quoteId: number,
  opts: { savePath?: string; overwrite?: boolean }
): Promise<unknown> {
  const { buffer, contentType, fileName, tooLarge } = await requestRawBytes(config, `/quotes/${seg(quoteId)}/pdf`);
  // The name is the server's own, built from the quote number (QuotePdf::filename(): letters, digits, - and _),
  // so it is kept when it has exactly that shape; anything else falls back to quote.pdf (task #8799).
  const name = fileName && /^[A-Za-z0-9_-]{1,80}\.pdf$/.test(fileName) ? fileName : 'quote.pdf';
  return renderDownload(config, buffer, contentType, {
    tooLarge,
    openUrl: `${appUrlOf(config)}/quotes/${seg(quoteId)}`,
    savePath: opts.savePath,
    overwrite: opts.overwrite,
    fileName: name,
    wrap: true,
  });
}

/**
 * Inline task media (field report F1): the storage path of an image or
 * video pasted into a task's HTML, editor shape only, one file deep. It is
 * matched ANYWHERE in the html, so `/tasks/media/<path>` and an old absolute
 * DO Spaces url of the same path are both found; the drop-in shape
 * (tasks/org-N/T/FILE, an attachment row) and draft paths are not.
 */
//
// The file-name class is the server's (TaskMediaController::PATH_PATTERN:
// no "/", whitespace or control character), so a name with "&" is found
// whole, minus the characters that end a url inside HTML: quotes, angle
// brackets, "?" (query), "#" (fragment) and a backslash.
export const INLINE_MEDIA_PATTERN = /tasks\/org-\d+\/\d+\/media\/[^\/\s\x00-\x1f\x7f"'<>?#\\]+/g;

export type InlineMediaRow = {
  path: string;
  file_name: string;
  source: 'description' | 'comment';
  comment_id?: number;
};

export function inlineMediaPaths(html: string | undefined | null): string[] {
  const found = String(html ?? '').match(INLINE_MEDIA_PATTERN) ?? [];
  return [...new Set(found)];
}

/** One row per distinct path, in order of first appearance: the description first, then each comment. */
export function inlineMediaRows(task: any, comments: any): InlineMediaRow[] {
  const list: any[] = Array.isArray(comments) ? comments : (comments?.data ?? []);
  const rows: InlineMediaRow[] = [];
  const seen = new Set<string>();
  const add = (path: string, source: InlineMediaRow['source'], commentId?: number) => {
    if (seen.has(path)) return;
    seen.add(path);
    rows.push({
      path,
      file_name: path.split('/').pop() as string,
      source,
      ...(commentId !== undefined ? { comment_id: commentId } : {}),
    });
  };
  for (const p of inlineMediaPaths(task?.description)) add(p, 'description');
  for (const c of list) for (const p of inlineMediaPaths(c?.body)) add(p, 'comment', c?.id);
  return rows;
}

/**
 * Download one inline media file (GET /api/v1/tasks/{id}/media?path=...).
 * The server 404s a path the task's description or public comments do not
 * contain. The path travels as a QUERY value. requestRawBytes follows a
 * redirect to signed storage by hand and sends no X-API-Key there.
 */
export async function downloadTaskMedia(
  config: ClokioConfig,
  taskId: number,
  path: string,
  opts: { savePath?: string; overwrite?: boolean }
): Promise<unknown> {
  const { buffer, contentType, tooLarge } = await requestRawBytes(config, `/tasks/${seg(taskId)}/media`, { path });
  return renderDownload(config, buffer, contentType, {
    tooLarge,
    openUrl: `${appUrlOf(config)}/tasks/${seg(taskId)}/view`,
    savePath: opts.savePath,
    overwrite: opts.overwrite,
    fileName: typeHintOnly(path.split('/').pop()),
  });
}

/**
 * Wrap the content part of a capText body; the truncation notice (ours) stays
 * outside the wrapper.
 */
function wrapCapped(body: string, truncated: boolean): string {
  if (!truncated) return wrapUntrusted(body);
  return wrapUntrusted(body.slice(0, TEXT_INLINE_LIMIT)) + body.slice(TEXT_INLINE_LIMIT);
}

/**
 * Turn downloaded bytes into the most useful result for their type. Shared by
 * the task, doc and ticket downloads so all behave identically, except that
 * `wrap` (ticket files only) puts the customer's text, PDF text and ZIP entry
 * names inside the untrusted-content wrapper. Images stay images.
 */
export async function renderDownload(
  config: ClokioConfig,
  buffer: Buffer,
  contentType: string,
  opts: { fileName?: string; savePath?: string; overwrite?: boolean; wrap?: boolean } & DownloadExtras
): Promise<unknown> {
  // Over the download cap (HTTP mode): nothing was read, so only describe it.
  if (opts.tooLarge) {
    const size = opts.tooLarge.bytes ? `, ${(opts.tooLarge.bytes / 1024 / 1024).toFixed(1)} MB` : '';
    return (
      `[file too large to read here: ${contentType}${size}]\n\n` +
      `The remote connector reads files up to ${HTTP_DOWNLOAD_MAX_BYTES / 1024 / 1024} MB, and this one is larger. ` +
      openInClokio(opts.openUrl)
    );
  }

  const kb = (buffer.byteLength / 1024).toFixed(1);

  if (opts.savePath) {
    const abs = await saveBuffer(config, buffer, opts.savePath, opts.overwrite ?? false);
    const saved: SavedFile = {
      saved_to: abs,
      file_name: opts.fileName,
      mime_type: contentType,
      file_size: buffer.byteLength,
      sha256: await sha256Hex(buffer),
    };
    return saved;
  }

  const ext = extensionOf(opts.fileName);

  // PDF -> text
  if (ext === 'pdf' || contentType.includes('application/pdf')) {
    if (transportOf(config) === 'http' && buffer.byteLength > HTTP_PDF_EXTRACT_MAX_BYTES) {
      return {
        kind: 'pdf',
        error:
          `This PDF is larger than ${HTTP_PDF_EXTRACT_MAX_BYTES / 1024 / 1024} MB, so its text is not extracted ` +
          `on the remote connector. ${openInClokio(opts.openUrl)}`,
        file_size: buffer.byteLength,
      };
    }
    try {
      const { text, pages } = await extractPdfText(buffer);
      const { body, truncated } = capText(config, text);
      return {
        kind: 'pdf',
        pages,
        truncated,
        file_size: buffer.byteLength,
        text: opts.wrap ? wrapCapped(body, truncated) : body,
      };
    } catch (e) {
      return {
        kind: 'pdf',
        error: `Could not extract text from this PDF: ${(e as Error).message}. ` +
          'It may be encrypted or image-only.' +
          saveHint(config, 'Pass save_path to write the raw file to disk.'),
        file_size: buffer.byteLength,
      };
    }
  }

  // ZIP -> entry list
  if (ext === 'zip' || contentType.includes('application/zip')) {
    try {
      const listed = listZipEntries(buffer);
      const entries = opts.wrap ? listed.map((e) => ({ ...e, name: wrapInline(e.name) })) : listed;
      return { kind: 'zip', entry_count: entries.length, entries };
    } catch (e) {
      return {
        kind: 'zip',
        error: `Could not list this ZIP: ${(e as Error).message}.` + saveHint(config, 'Pass save_path to write it to disk.'),
        file_size: buffer.byteLength,
      };
    }
  }

  // Image -> hand it to the model
  const imageMime = imageMimeFor(contentType, opts.fileName);
  if (imageMime) {
    if (buffer.byteLength > IMAGE_INLINE_LIMIT) {
      return (
        `[image: ${imageMime}, ${kb} KB] - too large to return inline ` +
        `(limit ${(IMAGE_INLINE_LIMIT / 1024 / 1024).toFixed(0)} MB).` +
        saveHint(config, 'Pass save_path to write it to disk.')
      );
    }
    const result: McpContentResult = mcpContent([
      {
        type: 'image' as const,
        data: buffer.toString('base64'),
        mimeType: imageMime,
      },
    ]);
    return result;
  }

  // Text -> decoded text (capped)
  if (looksLikeText(contentType, opts.fileName)) {
    const { body, truncated } = capText(config, buffer.toString('utf8'));
    const shown = opts.wrap ? wrapCapped(body, truncated) : body;
    if (!truncated) return shown;
    return `[truncated: showing the first ${TEXT_INLINE_LIMIT.toLocaleString()} characters of ${kb} KB]\n\n${shown}`;
  }

  // Anything else -> describe it.
  return (
    `[binary file: ${contentType}, ${kb} KB]\n\n` +
    'The bytes are not included - they would be unreadable here and would cost a great deal of context. ' +
    (transportOf(config) === 'stdio'
      ? 'Pass save_path to write the file to disk, or ask the person to open it in Clokio.'
      : openInClokio(opts.openUrl))
  );
}

/**
 * The shape of an attachment row as the API returns it. Only the fields this
 * module reasons about are named; the rest pass through untouched.
 */
interface AttachmentRow {
  id: number;
  file_name?: string;
  created_at?: string;
  uploaded_at?: string;
  [key: string]: unknown;
}

/**
 * Coerce whatever the attachments endpoint returned into a plain array of rows,
 * or null if it is not list-shaped.
 *
 * request() returns the bare `data` array for an un-paginated list TODAY, but it
 * returns `{data, meta}` the moment the API attaches a meta envelope (it does
 * for every paginated list). A bare `Array.isArray` check would then silently
 * drop is_latest stamping and make the bulk tool report "no list" over a task
 * that has attachments. Accept both shapes so the feature survives that change.
 */
/**
 * Turn an API-supplied file_name into a safe basename to write under a chosen
 * directory. The file_name is UNTRUSTED on the write path (same posture as the
 * redirect checks in client.ts): strip any directory part so `../`, an absolute
 * path or a Windows drive letter can only ever land a file INSIDE the target
 * directory. A name that was nothing but a path (yields '', '.' or '..') falls
 * back to a per-id name so it is still saved, just not where it asked.
 */
export function safeAttachmentName(rawName: string | undefined, id: number): string {
  // Split on BOTH separators: basename() on POSIX does not strip a Windows
  // backslash, so "..\\..\\evil" would survive a posix basename().
  const last = (rawName ?? '').split(/[\\/]/).pop() ?? '';
  return last && last !== '.' && last !== '..' ? last : `attachment-${id}`;
}

export function asAttachmentArray(value: unknown): AttachmentRow[] | null {
  if (Array.isArray(value)) return value as AttachmentRow[];
  if (
    value &&
    typeof value === 'object' &&
    Array.isArray((value as { data?: unknown }).data)
  ) {
    return (value as { data: AttachmentRow[] }).data;
  }
  return null;
}

/**
 * Stamp each attachment with is_latest: whether it is the newest upload bearing
 * its file_name on this task. "Newest" is decided by created_at (falling back to
 * uploaded_at, then id as a monotonic tiebreaker). A file_name with a single
 * upload is trivially latest.
 *
 * This is computed client-side rather than asked of the API, deliberately: the
 * API has no versioning concept, and the MCP is a thin wrapper that adds no
 * server state. The field is ADDITIVE - existing readers that ignore it are
 * unaffected.
 */
export function stampIsLatest<T extends AttachmentRow>(rows: T[]): Array<T & { is_latest: boolean }> {
  // Rank as a (timestamp, id) PAIR, compared lexicographically - never folded
  // into one number. A millisecond epoch is ~1.7e12; multiplying by an id to
  // make room overflows Number.MAX_SAFE_INTEGER (9e15), silently dropping the
  // id and losing the tiebreak - a real bug the tie test caught. A row with no
  // parseable stamp sorts below any that has one (-Infinity), then by id.
  const nameOf = (r: AttachmentRow): string => r.file_name ?? `__id_${r.id}`;
  const stampMs = (r: AttachmentRow): number => {
    const s = r.created_at ?? r.uploaded_at;
    const t = s ? Date.parse(s) : NaN;
    return Number.isNaN(t) ? -Infinity : t;
  };
  // true if a ranks strictly higher than b (newer stamp, or equal stamp + higher id).
  const higher = (a: AttachmentRow, b: AttachmentRow): boolean => {
    const ta = stampMs(a);
    const tb = stampMs(b);
    return ta !== tb ? ta > tb : a.id > b.id;
  };

  const winner = new Map<string, T>();
  for (const r of rows) {
    const name = nameOf(r);
    const current = winner.get(name);
    if (current === undefined || higher(r, current)) winner.set(name, r);
  }

  return rows.map((r) => ({
    ...r,
    is_latest: winner.get(nameOf(r))?.id === r.id,
  }));
}
