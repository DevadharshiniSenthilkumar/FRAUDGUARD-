import { AlertTriangle, CheckCircle2, Eye, FileImage, Fingerprint, ScanText, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AuthenticityAssessment, ForensicSeverity, ReceiptAnalysisResult } from '../lib/receiptTypes.ts';
import { formatCurrency } from '../lib/utils.ts';

function AuthenticityCue({ assessment }: { assessment: AuthenticityAssessment }) {
  if (assessment === 'likely_authentic') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 dark:text-sky-400">
        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>Likely Authentic (No AI/Tampering Cues)</span>
      </span>
    );
  }
  if (assessment === 'uncertain_review') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-300">
        <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>Uncertain — Auditor Verification Advised</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
      <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>High AI-Generation / Tampering Indicators</span>
    </span>
  );
}

function SignalSeverityLabel({ severity }: { severity: ForensicSeverity }) {
  if (severity === 'high_review') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
        <AlertTriangle className="w-3 h-3" aria-hidden="true" />
        <span>High Review</span>
      </span>
    );
  }
  if (severity === 'warning') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-300 whitespace-nowrap">
        <Eye className="w-3 h-3" aria-hidden="true" />
        <span>Warning</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 dark:text-sky-400 whitespace-nowrap">
      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
      <span>Normal</span>
    </span>
  );
}

export default function ReceiptForensicsPanel({
  analysis,
  claimedAmount,
}: {
  analysis: ReceiptAnalysisResult;
  claimedAmount?: number;
}) {
  const { ocr, forensics, metadata, duplicateImageMatches } = analysis;
  const amountDiffers =
    typeof claimedAmount === 'number' &&
    ocr.totalAmount > 0 &&
    Math.abs(claimedAmount - ocr.totalAmount) > Math.max(2, ocr.totalAmount * 0.05);

  return (
    <div className="space-y-4">
      {/* Authenticity Header & Scores */}
      <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#050914] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <ShieldAlert className="w-4 h-4 text-sky-500" aria-hidden="true" />
            <span>Bill Authenticity & AI-Generation Inspection (Advisory Only)</span>
          </div>
          <AuthenticityCue assessment={forensics.authenticityAssessment} />
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{forensics.auditorSummary}</p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 text-xs">
          <div>
            <div className="flex justify-between mb-1">
              <span className="text-slate-500 dark:text-slate-400">AI-Generated Image Likelihood</span>
              <span className="font-mono-tabular font-semibold">{forensics.aiGeneratedLikelihood}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full ${forensics.aiGeneratedLikelihood >= 50 ? 'bg-amber-500' : 'bg-sky-500'}`}
                style={{ width: `${Math.min(100, Math.max(2, forensics.aiGeneratedLikelihood))}%` }}
              />
            </div>
          </div>

          <div>
            <div className="flex justify-between mb-1">
              <span className="text-slate-500 dark:text-slate-400">Digital Tampering / Edit Likelihood</span>
              <span className="font-mono-tabular font-semibold">{forensics.tamperingLikelihood}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full ${forensics.tamperingLikelihood >= 45 ? 'bg-amber-500' : 'bg-sky-500'}`}
                style={{ width: `${Math.min(100, Math.max(2, forensics.tamperingLikelihood))}%` }}
              />
            </div>
          </div>
        </div>

        {/* Binary Metadata & Duplicate Image Hash */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-800/70 text-xs">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
              <FileImage className="w-3.5 h-3.5 text-sky-500" aria-hidden="true" />
              <span>File & EXIF Metadata</span>
            </div>
            <div className="text-slate-500 dark:text-slate-400 font-mono-tabular">
              {analysis.mimeType} · {(analysis.byteSize / 1024).toFixed(1)} KB
              {metadata.width && metadata.height ? ` · ${metadata.width}×${metadata.height}px` : ''}
            </div>
            <div className="text-slate-600 dark:text-slate-300">
              Camera EXIF: {metadata.hasCameraExif ? metadata.cameraHints.join(', ') : 'No hardware camera tags in header'}
            </div>
            {metadata.aiGeneratorTags.length > 0 && (
              <div className="text-amber-700 dark:text-amber-400 font-medium">
                AI Generator Signatures: {metadata.aiGeneratorTags.join(', ')}
              </div>
            )}
            {metadata.softwareTags.length > 0 && (
              <div className="text-amber-600 dark:text-amber-300 font-medium">
                Editor Software Tags: {metadata.softwareTags.join(', ')}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
              <Fingerprint className="w-3.5 h-3.5 text-sky-500" aria-hidden="true" />
              <span>Image SHA-256 Fingerprint</span>
            </div>
            <div className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 break-all">
              {analysis.sha256Hash}
            </div>
            {duplicateImageMatches.length > 0 ? (
              <div className="text-amber-700 dark:text-amber-400 font-medium">
                Matches prior claim:{' '}
                {duplicateImageMatches.map((m, idx) => (
                  <span key={m.claim_id}>
                    {idx > 0 ? ', ' : ''}
                    <Link to={`/claims/${m.claim_id}`} className="underline font-mono-tabular">
                      {m.claim_number}
                    </Link>
                  </span>
                ))}
              </div>
            ) : (
              <div className="text-sky-700 dark:text-sky-400">Unique image digest across stored claims</div>
            )}
          </div>
        </div>
      </div>

      {/* Forensic Signals + OCR Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Forensic Signals */}
        <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">Observed Forensic Signals</h3>
          {forensics.forensicSignals.length === 0 ? (
            <p className="text-xs text-slate-500">No anomalies reported.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {forensics.forensicSignals.map((sig, i) => (
                <li key={i} className="p-2.5 rounded border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-[#050914]">
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span className="font-medium text-slate-800 dark:text-slate-100">{sig.signal}</span>
                    <SignalSeverityLabel severity={sig.severity} />
                  </div>
                  <p className="text-slate-600 dark:text-slate-400">{sig.detail}</p>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* OCR Extraction Details */}
        <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
              <ScanText className="w-3.5 h-3.5 text-sky-500" aria-hidden="true" />
              <span>OCR Extracted Bill Data</span>
            </div>
            <span className="font-mono-tabular text-slate-500">
              OCR Confidence: {Math.round(ocr.ocrConfidence * 100)}%
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 p-2.5 rounded bg-slate-50 dark:bg-[#050914] border border-slate-200/70 dark:border-slate-800">
            <div>
              <span className="text-slate-500 block">Merchant</span>
              <span className="font-medium">{ocr.merchantName}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Invoice / Receipt #</span>
              <span className="font-mono-tabular">{ocr.invoiceNumber || 'Not printed'}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Receipt Date</span>
              <span className="font-mono-tabular">{ocr.receiptDate || 'Unreadable'}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Payment Hint</span>
              <span>{ocr.paymentMethodHint || 'Unknown'}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Subtotal + Tax</span>
              <span className="font-mono-tabular">
                {formatCurrency(ocr.subtotalAmount)} + {formatCurrency(ocr.taxAmount)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Printed Total ({ocr.currency})</span>
              <span className="font-mono-tabular font-semibold">{formatCurrency(ocr.totalAmount)}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={
                ocr.mathConsistent
                  ? 'text-sky-700 dark:text-sky-400 font-medium'
                  : 'text-amber-700 dark:text-amber-400 font-semibold'
              }
            >
              {ocr.mathConsistent ? 'Arithmetic reconciles cleanly' : `Math check failed: ${ocr.mathDiscrepancyDetail}`}
            </span>
            {amountDiffers && (
              <span className="text-amber-700 dark:text-amber-400 font-semibold">
                Claimed ({formatCurrency(claimedAmount!)}) differs from OCR total ({formatCurrency(ocr.totalAmount)})
              </span>
            )}
          </div>

          {ocr.lineItems.length > 0 && (
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-1.5 px-2.5">Item</th>
                    <th className="py-1.5 px-2.5 text-right">Qty</th>
                    <th className="py-1.5 px-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {ocr.lineItems.map((li, idx) => (
                    <tr key={idx}>
                      <td className="py-1.5 px-2.5">{li.description}</td>
                      <td className="py-1.5 px-2.5 text-right font-mono-tabular">{li.quantity}</td>
                      <td className="py-1.5 px-2.5 text-right font-mono-tabular">{formatCurrency(li.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
