import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';

export type AllowedReceiptMime = 'image/jpeg' | 'image/png' | 'image/webp';
export type AuthenticityAssessment = 'likely_authentic' | 'uncertain_review' | 'suspected_ai_or_tampered';
export type ForensicSeverity = 'normal' | 'warning' | 'high_review';

export interface ReceiptBinaryMetadata {
  width: number | null;
  height: number | null;
  hasCameraExif: boolean;
  cameraHints: string[];
  softwareTags: string[];
  aiGeneratorTags: string[];
  hasXmpOrTextChunks: boolean;
}

export interface ReceiptLineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface ReceiptOcrExtraction {
  isExpenseReceipt: boolean;
  merchantName: string;
  merchantCategory: string;
  currency: string;
  subtotalAmount: number;
  taxAmount: number;
  totalAmount: number;
  receiptDate: string;
  invoiceNumber: string;
  paymentMethodHint: string;
  lineItems: ReceiptLineItem[];
  mathConsistent: boolean;
  mathDiscrepancyDetail: string;
  ocrConfidence: number;
  rawOcrSummary: string;
}

export interface ReceiptForensicSignal {
  signal: string;
  severity: ForensicSeverity;
  detail: string;
}

export interface ReceiptForensicReport {
  authenticityAssessment: AuthenticityAssessment;
  aiGeneratedLikelihood: number;
  tamperingLikelihood: number;
  forensicSignals: ReceiptForensicSignal[];
  auditorSummary: string;
}

export interface AnalyzedReceiptResult {
  fileName: string;
  mimeType: AllowedReceiptMime;
  byteSize: number;
  sha256Hash: string;
  metadata: ReceiptBinaryMetadata;
  ocr: ReceiptOcrExtraction;
  forensics: ReceiptForensicReport;
}

export class ReceiptForensicsError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_MIMES = new Set<string>(['image/jpeg', 'image/png', 'image/webp']);

const VALID_CATEGORIES = new Set([
  'Travel',
  'Meals',
  'Software',
  'Hardware',
  'Consulting',
  'Conference',
  'Logistics',
]);

const AI_SIGNATURE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'Midjourney', regex: /midjourney/i },
  { label: 'DALL-E', regex: /dall[-·\s]?e/i },
  { label: 'Stable Diffusion', regex: /stable[\s_-]?diffusion/i },
  { label: 'ComfyUI', regex: /comfyui/i },
  { label: 'Automatic1111', regex: /automatic1111/i },
  { label: 'Adobe Firefly', regex: /firefly/i },
  { label: 'Imagen', regex: /\bimagen\b/i },
  { label: 'Ideogram', regex: /ideogram/i },
  { label: 'Leonardo AI', regex: /leonardo\.ai/i },
  { label: 'DreamStudio', regex: /dreamstudio/i },
  { label: 'SynthID / AI C2PA', regex: /(synthid|trainedalgorithmicmedia|digitalSourceType.*generative)/i },
  { label: 'AI Generated Tag', regex: /ai[\s_-]?generated/i },
];

const EDITOR_SOFTWARE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'Adobe Photoshop', regex: /adobe photoshop|photoshop/i },
  { label: 'Canva', regex: /\bcanva\b/i },
  { label: 'GIMP', regex: /\bgimp\b/i },
  { label: 'Figma', regex: /\bfigma\b/i },
  { label: 'Adobe Illustrator', regex: /illustrator/i },
  { label: 'Adobe Lightroom', regex: /lightroom/i },
  { label: 'Pixelmator', regex: /pixelmator/i },
  { label: 'Affinity Photo', regex: /affinity photo/i },
  { label: 'Picsart', regex: /picsart/i },
  { label: 'Snapseed', regex: /snapseed/i },
];

const CAMERA_EXIF_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'EXIF Header', regex: /Exif\0\0/ },
  { label: 'Apple / iPhone', regex: /\b(apple|iphone|ipad)\b/i },
  { label: 'Samsung', regex: /\bsamsung\b/i },
  { label: 'Google Pixel', regex: /\bpixel\s?\d/i },
  { label: 'Canon', regex: /\bcanon\b/i },
  { label: 'Nikon', regex: /\bnikon\b/i },
  { label: 'Sony', regex: /\bsony\b/i },
  { label: 'Xiaomi', regex: /\bxiaomi\b/i },
  { label: 'OnePlus', regex: /\boneplus\b/i },
];

export function stripBase64DataPrefix(raw: string): { base64: string; embeddedMime?: string } {
  const trimmed = raw.trim();
  const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/is.exec(trimmed);
  if (match) {
    return {
      embeddedMime: match[1].toLowerCase(),
      base64: match[2].replace(/\s+/g, ''),
    };
  }
  return { base64: trimmed.replace(/\s+/g, '') };
}

export function validateReceiptImageBuffer(
  buf: Buffer,
  claimedMime: string
): { valid: boolean; reason?: string } {
  if (!ALLOWED_MIMES.has(claimedMime)) {
    return { valid: false, reason: 'Only JPEG, PNG, and WebP receipt photos are supported.' };
  }
  if (buf.length < 64) {
    return { valid: false, reason: 'Uploaded image file is too small or empty.' };
  }
  if (buf.length > MAX_RECEIPT_BYTES) {
    return { valid: false, reason: 'Receipt photo exceeds the 5 MB file size limit.' };
  }

  if (claimedMime === 'image/jpeg') {
    const ok = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    return ok ? { valid: true } : { valid: false, reason: 'File bytes do not match a valid JPEG header.' };
  }

  if (claimedMime === 'image/png') {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const ok = sig.every((b, idx) => buf[idx] === b);
    return ok ? { valid: true } : { valid: false, reason: 'File bytes do not match a valid PNG signature.' };
  }

  if (claimedMime === 'image/webp') {
    const riff = buf.subarray(0, 4).toString('ascii') === 'RIFF';
    const webp = buf.subarray(8, 12).toString('ascii') === 'WEBP';
    return riff && webp
      ? { valid: true }
      : { valid: false, reason: 'File bytes do not match a valid WebP container header.' };
  }

  return { valid: false, reason: 'Unsupported image format.' };
}

function parsePngDimensions(buf: Buffer): { width: number | null; height: number | null } {
  if (buf.length < 24) return { width: null, height: null };
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') return { width: null, height: null };
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function parseJpegDimensions(buf: Buffer): { width: number | null; height: number | null } {
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = buf[offset + 1];
    // SOF0..SOF3 (excluding DHT 0xC4)
    if (marker >= 0xc0 && marker <= 0xc3) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      return { width, height };
    }
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 4 > buf.length) break;
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2) break;
    offset += 2 + segLen;
  }
  return { width: null, height: null };
}

/**
 * Extracts deterministic binary image metadata (dimensions, EXIF camera hints,
 * editing software signatures, and explicit AI-generator metadata tags).
 */
export function extractBinaryImageMetadata(buf: Buffer, mimeType: AllowedReceiptMime): ReceiptBinaryMetadata {
  let width: number | null = null;
  let height: number | null = null;
  if (mimeType === 'image/png') {
    ({ width, height } = parsePngDimensions(buf));
  } else if (mimeType === 'image/jpeg') {
    ({ width, height } = parseJpegDimensions(buf));
  }

  // Inspect leading metadata chunks + trailing footer safely as latin1 text
  const head = buf.subarray(0, Math.min(buf.length, 131072)).toString('latin1');
  const tailStart = Math.max(0, buf.length - 65536);
  const tail = tailStart > 0 ? buf.subarray(tailStart).toString('latin1') : '';
  const combined = `${head}\n${tail}`;

  const aiGeneratorTags = AI_SIGNATURE_PATTERNS.filter((p) => p.regex.test(combined)).map((p) => p.label);
  const softwareTags = EDITOR_SOFTWARE_PATTERNS.filter((p) => p.regex.test(combined)).map((p) => p.label);
  const cameraHints = CAMERA_EXIF_PATTERNS.filter((p) => p.regex.test(combined)).map((p) => p.label);

  const hasXmpOrTextChunks = /<x:xmpmeta|xmlns:xmp|tEXt|iTXt|zTXt|Exif\0\0/i.test(combined);
  const hasCameraExif = cameraHints.length > 0;

  return {
    width,
    height,
    hasCameraExif,
    cameraHints,
    softwareTags,
    aiGeneratorTags,
    hasXmpOrTextChunks,
  };
}

const RECEIPT_ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    isExpenseReceipt: { type: 'boolean', description: 'True if image shows a receipt, bill, or invoice.' },
    merchantName: { type: 'string', description: 'Extracted vendor/merchant name.' },
    merchantCategory: {
      type: 'string',
      description: 'Best matching expense category: Travel, Meals, Software, Hardware, Consulting, Conference, or Logistics.',
    },
    currency: { type: 'string', description: '3-letter currency code such as USD.' },
    subtotalAmount: { type: 'number', description: 'Subtotal before tax (0 if not listed).' },
    taxAmount: { type: 'number', description: 'Tax amount (0 if not listed).' },
    totalAmount: { type: 'number', description: 'Final total amount on the bill.' },
    receiptDate: { type: 'string', description: 'ISO YYYY-MM-DD date if visible, else empty string.' },
    invoiceNumber: { type: 'string', description: 'Receipt or invoice number if visible, else empty string.' },
    paymentMethodHint: { type: 'string', description: 'Card or payment hint shown on bill (never invent).' },
    lineItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          description: { type: 'string' },
          quantity: { type: 'number' },
          unitPrice: { type: 'number' },
          lineTotal: { type: 'number' },
        },
        required: ['description', 'quantity', 'unitPrice', 'lineTotal'],
      },
    },
    mathConsistent: { type: 'boolean', description: 'Whether line items / subtotal + tax reconcile cleanly with totalAmount.' },
    mathDiscrepancyDetail: { type: 'string', description: 'Explanation if arithmetic disagrees, else "Totals reconcile".' },
    ocrConfidence: { type: 'number', description: 'OCR readability confidence from 0 to 1.' },
    rawOcrSummary: { type: 'string', description: 'Concise readable transcription of the key bill fields.' },
    authenticityAssessment: {
      type: 'string',
      description: 'One of: likely_authentic, uncertain_review, suspected_ai_or_tampered',
    },
    aiGeneratedLikelihood: { type: 'number', description: '0-100 likelihood that this receipt image is AI-generated.' },
    tamperingLikelihood: { type: 'number', description: '0-100 likelihood that amounts, dates, or fonts were digitally edited.' },
    forensicSignals: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          signal: { type: 'string' },
          severity: { type: 'string', description: 'normal, warning, or high_review' },
          detail: { type: 'string' },
        },
        required: ['signal', 'severity', 'detail'],
      },
    },
    auditorSummary: {
      type: 'string',
      description: 'Neutral, non-accusatory summary of visual/structural authenticity evidence for a human auditor.',
    },
  },
  required: [
    'isExpenseReceipt',
    'merchantName',
    'merchantCategory',
    'currency',
    'subtotalAmount',
    'taxAmount',
    'totalAmount',
    'receiptDate',
    'invoiceNumber',
    'paymentMethodHint',
    'lineItems',
    'mathConsistent',
    'mathDiscrepancyDetail',
    'ocrConfidence',
    'rawOcrSummary',
    'authenticityAssessment',
    'aiGeneratedLikelihood',
    'tamperingLikelihood',
    'forensicSignals',
    'auditorSummary',
  ],
};

function normalizeGeminiError(err: unknown): ReceiptForensicsError {
  const rawMsg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(rawMsg)) {
    return new ReceiptForensicsError(
      403,
      'Gemini API authorization failed. Check your GEMINI_API_KEY in the Settings > Secrets panel.'
    );
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(rawMsg)) {
    return new ReceiptForensicsError(
      429,
      'Gemini API quota limit reached. Try again shortly or verify your billing-enabled key in Settings > Secrets.'
    );
  }
  if (/400|INVALID_ARGUMENT/i.test(rawMsg)) {
    return new ReceiptForensicsError(400, `Receipt image could not be processed by Gemini: ${rawMsg}`);
  }
  return new ReceiptForensicsError(502, `Receipt OCR & forensic analysis failed: ${rawMsg}`);
}

export async function analyzeReceiptImage(params: {
  imageBase64: string;
  mimeType: string;
  fileName?: string;
}): Promise<AnalyzedReceiptResult> {
  const { base64, embeddedMime } = stripBase64DataPrefix(params.imageBase64);
  const resolvedMime = (embeddedMime || params.mimeType || '').toLowerCase().trim() as AllowedReceiptMime;

  const buf = Buffer.from(base64, 'base64');
  const validation = validateReceiptImageBuffer(buf, resolvedMime);
  if (!validation.valid) {
    throw new ReceiptForensicsError(400, validation.reason || 'Invalid receipt image.');
  }

  const fileName = (params.fileName || 'receipt-upload').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  const sha256Hash = crypto.createHash('sha256').update(buf).digest('hex');
  const metadata = extractBinaryImageMetadata(buf, resolvedMime);

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new ReceiptForensicsError(
      503,
      'GEMINI_API_KEY is not configured. Open Settings > Secrets to set GEMINI_API_KEY for photo OCR and AI-generated bill checks.'
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const metadataContext = JSON.stringify({
    fileName,
    mimeType: resolvedMime,
    byteSize: buf.length,
    dimensions: metadata.width && metadata.height ? `${metadata.width}x${metadata.height}` : 'unknown',
    hasCameraExif: metadata.hasCameraExif,
    cameraHints: metadata.cameraHints,
    editorSoftwareTags: metadata.softwareTags,
    aiGeneratorTags: metadata.aiGeneratorTags,
  });

  const prompt = [
    'Perform two strict tasks on this uploaded receipt/invoice image:',
    '1) OCR & Financial Extraction: Transcribe merchantName, category (map to one of Travel, Meals, Software, Hardware, Consulting, Conference, Logistics), subtotalAmount, taxAmount, totalAmount, currency, receiptDate (YYYY-MM-DD if legible), invoiceNumber, paymentMethodHint, and lineItems. Verify whether line items and subtotal + tax accurately sum to totalAmount.',
    '2) Forensic Authenticity & AI-Generation Inspection (ADVISORY EVIDENCE ONLY — never declare guilt): Carefully inspect typography, kerning, baseline alignment, paper texture/grain, lighting reflections, gibberish/warped micro-text typical of diffusion models, spliced/re-rendered digits around amounts or dates, repetitive background artifacts, and combine with this verified server-extracted binary metadata:',
    metadataContext,
    'Note: Legitimate scanned PDFs or thermal receipts may lack camera EXIF; do not flag missing EXIF alone as AI-generated unless accompanied by visual or structural anomalies.',
  ].join('\n');

  let interactionOutput = '';
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction:
          'You are an expert forensic document examiner and expense OCR engine for FRAUDGUARD. Output strictly valid JSON matching the schema. Always frame findings as advisory evidence for human auditor review, never declaring anyone guilty.',
        input: [
          {
            type: 'image',
            mime_type: resolvedMime,
            data: base64,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RECEIPT_ANALYSIS_SCHEMA,
        },
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });

      interactionOutput = interaction.output_text?.trim() || '';
      if (interactionOutput) break;
      lastError = new Error('Empty response returned from Gemini OCR.');
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Do not retry on 4xx client/auth errors
      if (/400|401|403|404|INVALID_ARGUMENT|PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
        throw normalizeGeminiError(err);
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  }

  if (!interactionOutput) {
    throw normalizeGeminiError(lastError);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(interactionOutput) as Record<string, unknown>;
  } catch {
    throw new ReceiptForensicsError(502, 'Gemini returned non-JSON OCR output. Please retry.');
  }

  const category = VALID_CATEGORIES.has(String(parsed.merchantCategory))
    ? String(parsed.merchantCategory)
    : 'Travel';

  const ocr: ReceiptOcrExtraction = {
    isExpenseReceipt: Boolean(parsed.isExpenseReceipt ?? true),
    merchantName: String(parsed.merchantName || 'Unknown Merchant').slice(0, 120),
    merchantCategory: category,
    currency: String(parsed.currency || 'USD').toUpperCase().slice(0, 6),
    subtotalAmount: Math.max(0, Number(parsed.subtotalAmount || 0)),
    taxAmount: Math.max(0, Number(parsed.taxAmount || 0)),
    totalAmount: Math.max(0, Number(parsed.totalAmount || 0)),
    receiptDate: String(parsed.receiptDate || '').slice(0, 20),
    invoiceNumber: String(parsed.invoiceNumber || '').slice(0, 60),
    paymentMethodHint: String(parsed.paymentMethodHint || 'Unknown').slice(0, 60),
    lineItems: Array.isArray(parsed.lineItems)
      ? parsed.lineItems.slice(0, 25).map((li) => {
          const item = li as Record<string, unknown>;
          return {
            description: String(item.description || 'Item').slice(0, 120),
            quantity: Math.max(0, Number(item.quantity || 1)),
            unitPrice: Math.max(0, Number(item.unitPrice || 0)),
            lineTotal: Math.max(0, Number(item.lineTotal || 0)),
          };
        })
      : [],
    mathConsistent: Boolean(parsed.mathConsistent ?? true),
    mathDiscrepancyDetail: String(parsed.mathDiscrepancyDetail || 'Totals checked').slice(0, 240),
    ocrConfidence: Math.min(1, Math.max(0, Number(parsed.ocrConfidence ?? 0.8))),
    rawOcrSummary: String(parsed.rawOcrSummary || '').slice(0, 600),
  };

  let aiScore = Math.min(100, Math.max(0, Math.round(Number(parsed.aiGeneratedLikelihood || 0))));
  let tamperScore = Math.min(100, Math.max(0, Math.round(Number(parsed.tamperingLikelihood || 0))));

  const rawSignals = Array.isArray(parsed.forensicSignals)
    ? parsed.forensicSignals.slice(0, 10).map((s) => {
        const sig = s as Record<string, unknown>;
        const sev = String(sig.severity || 'normal');
        return {
          signal: String(sig.signal || 'Visual Check').slice(0, 80),
          severity: (sev === 'high_review' || sev === 'warning' ? sev : 'normal') as ForensicSeverity,
          detail: String(sig.detail || '').slice(0, 240),
        };
      })
    : [];

  // Deterministic binary metadata checks fused transparently with multimodal analysis
  if (metadata.aiGeneratorTags.length > 0) {
    aiScore = Math.max(aiScore, 90);
    rawSignals.unshift({
      signal: 'AI Generator Metadata Signature',
      severity: 'high_review',
      detail: `File metadata header contains generator signature(s): ${metadata.aiGeneratorTags.join(', ')}.`,
    });
  }

  if (metadata.softwareTags.length > 0) {
    tamperScore = Math.max(tamperScore, 68);
    rawSignals.unshift({
      signal: 'Image Editing Software Tag',
      severity: 'warning',
      detail: `Binary file chunks reference graphics editor(s): ${metadata.softwareTags.join(', ')}.`,
    });
  }

  if (!ocr.mathConsistent) {
    tamperScore = Math.max(tamperScore, 55);
    rawSignals.push({
      signal: 'Receipt Arithmetic Mismatch',
      severity: 'warning',
      detail: ocr.mathDiscrepancyDetail || 'Line items / subtotal + tax do not match printed total.',
    });
  }

  if (!ocr.isExpenseReceipt) {
    rawSignals.unshift({
      signal: 'Non-Receipt Image Warning',
      severity: 'high_review',
      detail: 'Visual inspection indicates this image may not depict a genuine expense receipt or invoice.',
    });
  }

  const rawAssessment = String(parsed.authenticityAssessment || 'uncertain_review');
  let assessment: AuthenticityAssessment =
    rawAssessment === 'likely_authentic' ||
    rawAssessment === 'uncertain_review' ||
    rawAssessment === 'suspected_ai_or_tampered'
      ? rawAssessment
      : 'uncertain_review';

  if (aiScore >= 65 || tamperScore >= 70 || !ocr.isExpenseReceipt) {
    assessment = 'suspected_ai_or_tampered';
  } else if ((aiScore >= 35 || tamperScore >= 40 || !ocr.mathConsistent) && assessment === 'likely_authentic') {
    assessment = 'uncertain_review';
  }

  const forensics: ReceiptForensicReport = {
    authenticityAssessment: assessment,
    aiGeneratedLikelihood: aiScore,
    tamperingLikelihood: tamperScore,
    forensicSignals: rawSignals,
    auditorSummary: String(
      parsed.auditorSummary ||
        'Advisory visual and metadata inspection completed. Human auditor verification is recommended.'
    ).slice(0, 420),
  };

  return {
    fileName,
    mimeType: resolvedMime,
    byteSize: buf.length,
    sha256Hash,
    metadata,
    ocr,
    forensics,
  };
}
