import path from 'node:path';

/**
 * Normalizes extracted text while preserving paragraph breaks.
 */
function normalizeText(raw) {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts text page-by-page from a PDF buffer using pdfjs-dist.
 * @param {Buffer|Uint8Array} buffer
 * @returns {Promise<Array<{ pageNumber: number, text: string }>>}
 */
export async function extractPdfPages(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = buffer instanceof Uint8Array ? new Uint8Array(buffer) : new Uint8Array(Buffer.from(buffer));

  const loadingTask = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0
  });

  const pdfDoc = await loadingTask.promise;
  const pages = [];

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum += 1) {
    const page = await pdfDoc.getPage(pageNum);
    const content = await page.getTextContent();
    let lastY = null;
    const parts = [];

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const y = item.transform?.[5] ?? null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) {
        parts.push('\n');
      } else if (parts.length > 0 && !parts[parts.length - 1].endsWith('\n') && !parts[parts.length - 1].endsWith(' ')) {
        parts.push(' ');
      }
      parts.push(item.str);
      lastY = y;
    }

    const text = normalizeText(parts.join(''));
    if (text.length > 0) {
      pages.push({ pageNumber: pageNum, text });
    }
  }

  return pages;
}

/**
 * Splits Markdown or plain text into logical sections/pages (~1,800 chars or top-level headings)
 * so citations always reference a meaningful page/section number.
 */
export function extractTextPages(rawText, maxCharsPerPage = 1800) {
  const normalized = normalizeText(rawText);
  if (!normalized) return [];

  // Split by Markdown headings (# or ##) when present, otherwise by double newlines
  const blocks = normalized.split(/\n(?=#{1,2}\s)/g);
  const pages = [];
  let buffer = '';
  let pageNumber = 1;

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;

    if (buffer && buffer.length + trimmed.length + 2 > maxCharsPerPage) {
      pages.push({ pageNumber, text: buffer.trim() });
      pageNumber += 1;
      buffer = trimmed;
    } else {
      buffer = buffer ? `${buffer}\n\n${trimmed}` : trimmed;
    }
  }

  if (buffer.trim()) {
    pages.push({ pageNumber, text: buffer.trim() });
  }

  return pages;
}

/**
 * Unified extractor for .pdf, .md, and .txt files.
 */
export async function extractDocumentPages(filename, buffer) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.pdf') {
    const pages = await extractPdfPages(buffer);
    return { fileType: 'pdf', pages };
  }

  if (ext === '.md' || ext === '.markdown' || ext === '.txt') {
    const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer);
    const pages = extractTextPages(text);
    return { fileType: ext.replace('.', ''), pages };
  }

  throw new Error(`Unsupported file type "${ext}". Please upload .pdf, .md, or .txt files.`);
}
