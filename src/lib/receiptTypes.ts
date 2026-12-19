export type AuthenticityAssessment = 'likely_authentic' | 'uncertain_review' | 'suspected_ai_or_tampered';
export type ForensicSeverity = 'normal' | 'warning' | 'high_review';

export interface ReceiptAnalysisResult {
  analysisId?: string;
  id?: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  sha256Hash: string;
  matchedVendorId?: string | null;
  duplicateImageMatches: Array<{
    claim_id: string;
    claim_number: string;
    file_name: string;
    created_at: string;
  }>;
  metadata: {
    width: number | null;
    height: number | null;
    hasCameraExif: boolean;
    cameraHints: string[];
    softwareTags: string[];
    aiGeneratorTags: string[];
    hasXmpOrTextChunks: boolean;
  };
  ocr: {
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
    lineItems: Array<{
      description: string;
      quantity: number;
      unitPrice: number;
      lineTotal: number;
    }>;
    mathConsistent: boolean;
    mathDiscrepancyDetail: string;
    ocrConfidence: number;
    rawOcrSummary: string;
  };
  forensics: {
    authenticityAssessment: AuthenticityAssessment;
    aiGeneratedLikelihood: number;
    tamperingLikelihood: number;
    forensicSignals: Array<{
      signal: string;
      severity: ForensicSeverity;
      detail: string;
    }>;
    auditorSummary: string;
  };
}
