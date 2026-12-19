import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  FileUp,
  ImageUp,
  PlusCircle,
  ScanText,
  Search,
} from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import ReceiptForensicsPanel from '../components/ReceiptForensicsPanel.tsx';
import { InvestigationStatusLabel, RiskBandCue } from '../components/RiskCue.tsx';
import WorkspaceLayout from '../components/WorkspaceLayout.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { apiFetch } from '../lib/api.ts';
import type { ReceiptAnalysisResult } from '../lib/receiptTypes.ts';
import { formatCurrency, formatDateShort } from '../lib/utils.ts';

interface ClaimRow {
  id: string;
  claim_number: string;
  category: string;
  amount: number;
  submitted_at: string;
  description: string;
  employee_name: string;
  employee_department: string;
  vendor_name: string;
  sharedBankMatched: boolean;
  risk_score: number;
  risk_band: string;
  expected_loss: number;
  priority_score: number;
  investigation_status: string;
  topReasons: Array<{ summary: string }>;
}

type IntakeTab = 'photo' | 'manual' | 'csv';

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export default function ClaimsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [band, setBand] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const [sort, setSort] = useState('priority');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [showScorer, setShowScorer] = useState(true);
  const [intakeTab, setIntakeTab] = useState<IntakeTab>('photo');

  // Manual & OCR pre-filled form state
  const [empId, setEmpId] = useState('');
  const [vndId, setVndId] = useState('');
  const [appId, setAppId] = useState('');
  const [formCat, setFormCat] = useState('Travel');
  const [amount, setAmount] = useState('980');
  const [desc, setDesc] = useState('Client regional travel & lodging');
  const [receipt, setReceipt] = useState(true);
  const [persistClaim, setPersistClaim] = useState(true);

  // Photo receipt OCR + AI bill authenticity check state
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [photoMime, setPhotoMime] = useState<string>('');
  const [photoName, setPhotoName] = useState<string>('');
  const [photoClientError, setPhotoClientError] = useState<string>('');
  const [receiptAnalysis, setReceiptAnalysis] = useState<ReceiptAnalysisResult | null>(null);

  // CSV batch state
  const [csvText, setCsvText] = useState(
    'employee_id,vendor_id,approver_id,category,amount,description,receipt_attached\nemp_0001,vnd_0001,app_001,Travel,1850,Last-minute flight override,false\nemp_0002,vnd_0193,app_002,Consulting,1200,Advisory retainer,true'
  );

  const { data, isLoading } = useQuery({
    queryKey: ['claims', band, category, sort, search, page],
    queryFn: () =>
      apiFetch<{ total: number; page: number; pageSize: number; items: ClaimRow[] }>(
        `/claims?band=${encodeURIComponent(band)}&category=${encodeURIComponent(category)}&sort=${encodeURIComponent(sort)}&search=${encodeURIComponent(search)}&page=${page}&pageSize=25`
      ),
  });

  const { data: options } = useQuery({
    queryKey: ['entity-options'],
    queryFn: () =>
      apiFetch<{
        employees: Array<{ id: string; name: string; department: string }>;
        vendors: Array<{ id: string; name: string; category: string; is_verified: number }>;
        approvers: Array<{ id: string; name: string; department: string }>;
        policies: Array<{ id: string; category: string; max_amount: number }>;
      }>('/entities/options'),
  });

  const analyzeReceiptMutation = useMutation({
    mutationFn: () =>
      apiFetch<ReceiptAnalysisResult>('/claims/analyze-receipt', {
        method: 'POST',
        body: JSON.stringify({
          imageBase64: photoBase64,
          mimeType: photoMime,
          fileName: photoName,
        }),
      }),
    onSuccess: (res) => {
      setReceiptAnalysis(res);
      setReceipt(true);
      setPersistClaim(true);
      if (res.ocr.merchantCategory) {
        setFormCat(res.ocr.merchantCategory);
      }
      if (res.ocr.totalAmount > 0) {
        setAmount(String(res.ocr.totalAmount));
      }
      if (res.matchedVendorId) {
        setVndId(res.matchedVendorId);
      }
      const invTag = res.ocr.invoiceNumber ? ` · #${res.ocr.invoiceNumber}` : '';
      const dateTag = res.ocr.receiptDate ? ` (${res.ocr.receiptDate})` : '';
      setDesc(`${res.ocr.merchantName}${invTag}${dateTag}`.slice(0, 175));
    },
  });

  const predictMutation = useMutation({
    mutationFn: (attachedAnalysisId?: string) =>
      apiFetch<{
        claim: { id: string; claimNumber: string };
        prediction: {
          riskScore: number;
          riskBand: string;
          expectedLoss: number;
          topReasons: Array<{ summary: string }>;
        };
        latencyMs: number;
      }>('/predict', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: empId || options?.employees[0]?.id,
          vendorId: vndId || options?.vendors[0]?.id,
          approverId: appId || options?.approvers[0]?.id,
          category: formCat,
          amount: Number(amount),
          description: desc,
          receiptAttached: attachedAnalysisId ? true : receipt,
          persist: attachedAnalysisId ? true : persistClaim,
          receiptAnalysisId: attachedAnalysisId,
        }),
      }),
    onSuccess: (_data, attachedAnalysisId) => {
      if (persistClaim || attachedAnalysisId) {
        void queryClient.invalidateQueries({ queryKey: ['claims'] });
        void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      }
    },
  });

  const uploadMutation = useMutation({
    mutationFn: (payloadCsv: string) =>
      apiFetch<{ uploadedCount: number }>('/claims/upload', {
        method: 'POST',
        body: JSON.stringify({ csvText: payloadCsv }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['claims'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });

  const handleCsvFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_000_000) return;
    const text = await file.text();
    setCsvText(text);
  };

  const handleReceiptPhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setPhotoClientError('');
    setReceiptAnalysis(null);
    predictMutation.reset();

    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setPhotoClientError('Unsupported format. Upload a JPEG, PNG, or WebP receipt photo.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setPhotoClientError('Receipt image exceeds 5 MB limit.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const resultStr = String(reader.result || '');
      setPhotoPreviewUrl(resultStr);
      setPhotoBase64(resultStr);
      setPhotoMime(file.type);
      setPhotoName(file.name);
    };
    reader.onerror = () => {
      setPhotoClientError('Unable to read selected image file.');
    };
    reader.readAsDataURL(file);
  };

  const canUpload = user && ['Admin', 'Auditor', 'Finance Manager'].includes(user.role);
  const totalPages = Math.max(1, Math.ceil((data?.total || 0) / 25));

  const submitPredict = (e: FormEvent, withReceiptId?: string) => {
    e.preventDefault();
    predictMutation.mutate(withReceiptId);
  };

  return (
    <WorkspaceLayout
      title="Claims Queue & Live Scoring"
      subtitle="Upload receipt photos for OCR + AI-generated bill checks, score manual entries, or import CSV batches"
    >
      {/* Collapsible Multi-Mode Claim Intake Panel */}
      <div className="mb-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]">
        <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 dark:border-slate-800/70">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 text-sm font-semibold mr-2">
              <PlusCircle className="w-4 h-4 text-sky-500" aria-hidden="true" />
              <span>Claim Intake & Scoring</span>
            </span>
            <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#050914] p-0.5">
              <button
                type="button"
                onClick={() => {
                  setIntakeTab('photo');
                  setShowScorer(true);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors ${
                  intakeTab === 'photo' && showScorer
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Photo Receipt (OCR & AI Check)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIntakeTab('manual');
                  setShowScorer(true);
                }}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                  intakeTab === 'manual' && showScorer
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                Manual Single Claim
              </button>
              <button
                type="button"
                onClick={() => {
                  setIntakeTab('csv');
                  setShowScorer(true);
                }}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                  intakeTab === 'csv' && showScorer
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                CSV Batch Upload
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowScorer((s) => !s)}
            aria-expanded={showScorer}
            aria-label={showScorer ? 'Collapse claim intake panel' : 'Expand claim intake panel'}
            className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
          >
            {showScorer ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>

        {showScorer && (
          <div className="p-5">
            {/* TAB 1: Photo Receipt OCR + AI-Generation Check */}
            {intakeTab === 'photo' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* Photo Uploader & Preview */}
                  <div className="lg:col-span-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold">1. Upload Bill / Receipt Photo</h2>
                      <span className="text-[11px] text-slate-500">JPEG · PNG · WebP (max 5 MB)</span>
                    </div>

                    <label className="flex flex-col items-center justify-center p-5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914] hover:border-sky-500 transition-colors cursor-pointer text-center">
                      <ImageUp className="w-6 h-6 text-sky-500 mb-2" aria-hidden="true" />
                      <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        {photoName ? photoName : 'Select a receipt or invoice photo'}
                      </span>
                      <span className="text-[11px] text-slate-500 mt-1">
                        Extracts merchant, date, amount, line items via OCR and inspects for AI-generated or edited bill cues
                      </span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={handleReceiptPhoto}
                        className="sr-only"
                      />
                    </label>

                    {photoPreviewUrl && (
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#050914] p-2.5">
                        <img
                          src={photoPreviewUrl}
                          alt="Uploaded receipt preview"
                          className="max-h-60 w-full object-contain rounded"
                        />
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={!photoBase64 || analyzeReceiptMutation.isPending}
                      onClick={() => analyzeReceiptMutation.mutate()}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors disabled:opacity-40"
                    >
                      <ScanText className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {analyzeReceiptMutation.isPending
                          ? 'Running OCR & AI-Generation Forensics...'
                          : 'Extract OCR & Check Bill Authenticity'}
                      </span>
                    </button>

                    {(photoClientError || analyzeReceiptMutation.isError) && (
                      <p className="p-3 rounded-md border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
                        {photoClientError ||
                          (analyzeReceiptMutation.error instanceof Error
                            ? analyzeReceiptMutation.error.message
                            : 'Receipt analysis failed.')}
                      </p>
                    )}
                  </div>

                  {/* Pre-filled Submission Form from OCR */}
                  <div className="lg:col-span-7 space-y-3">
                    <h2 className="text-sm font-semibold">2. Review OCR Fields & Submit to Risk Engine</h2>
                    <form
                      onSubmit={(e) => submitPredict(e, receiptAnalysis?.analysisId)}
                      className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#050914] space-y-3"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Employee</label>
                          <select
                            value={empId || options?.employees[0]?.id || ''}
                            onChange={(e) => setEmpId(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1326]"
                          >
                            {options?.employees.map((e) => (
                              <option key={e.id} value={e.id}>
                                {e.name} ({e.department})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">
                            Vendor {receiptAnalysis?.ocr.merchantName ? `(OCR: ${receiptAnalysis.ocr.merchantName})` : ''}
                          </label>
                          <select
                            value={vndId || options?.vendors[0]?.id || ''}
                            onChange={(e) => setVndId(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1326]"
                          >
                            {options?.vendors.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.name} {v.is_verified ? '' : '(Unverified)'}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Category</label>
                          <select
                            value={formCat}
                            onChange={(e) => setFormCat(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1326]"
                          >
                            {['Travel', 'Meals', 'Software', 'Hardware', 'Consulting', 'Conference', 'Logistics'].map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Claim Amount (USD)</label>
                          <input
                            type="number"
                            min="0.01"
                            max="100000"
                            step="0.01"
                            required
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1326] font-mono-tabular"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Approver</label>
                          <select
                            value={appId || options?.approvers[0]?.id || ''}
                            onChange={(e) => setAppId(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1326]"
                          >
                            {options?.approvers.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name} ({a.department})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs text-slate-500 mb-1">Description (from OCR)</label>
                          <input
                            type="text"
                            required
                            value={desc}
                            onChange={(e) => setDesc(e.target.value)}
                            className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1326]"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <span className="text-[11px] text-slate-500">
                          {receiptAnalysis
                            ? 'Forensic AI-bill score & OCR mismatch checks will be included in risk scoring.'
                            : 'Run OCR extraction on a receipt photo first, or score directly.'}
                        </span>
                        <button
                          type="submit"
                          disabled={!receiptAnalysis || predictMutation.isPending}
                          className="px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors disabled:opacity-40"
                        >
                          {predictMutation.isPending ? 'Scoring & Saving...' : 'Score & Save Receipt Claim'}
                        </button>
                      </div>

                      {predictMutation.isError && (
                        <p className="text-xs text-amber-600 dark:text-amber-400">
                          {predictMutation.error instanceof Error ? predictMutation.error.message : 'Claim scoring failed'}
                        </p>
                      )}

                      {predictMutation.data && (
                        <div className="p-3 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1326] text-xs space-y-1.5">
                          <div className="flex items-center justify-between">
                            <RiskBandCue
                              band={predictMutation.data.prediction.riskBand}
                              score={predictMutation.data.prediction.riskScore}
                            />
                            <span className="font-mono-tabular text-slate-500">{predictMutation.data.latencyMs} ms</span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300">
                            {predictMutation.data.prediction.topReasons[0]?.summary}
                          </p>
                          <Link
                            to={`/claims/${predictMutation.data.claim.id}`}
                            className="inline-block text-sky-600 dark:text-sky-400 font-medium hover:underline"
                          >
                            Inspect saved claim & forensic report ({predictMutation.data.claim.claimNumber})
                          </Link>
                        </div>
                      )}
                    </form>
                  </div>
                </div>

                {receiptAnalysis && (
                  <ReceiptForensicsPanel analysis={receiptAnalysis} claimedAmount={Number(amount) || 0} />
                )}
              </div>
            )}

            {/* TAB 2: Manual Single Claim Predictor */}
            {intakeTab === 'manual' && (
              <form onSubmit={(e) => submitPredict(e)} className="max-w-2xl space-y-3">
                <h2 className="text-sm font-semibold">Single Claim Real-Time Scorer</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Employee</label>
                    <select
                      value={empId || options?.employees[0]?.id || ''}
                      onChange={(e) => setEmpId(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
                    >
                      {options?.employees.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name} ({e.department})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Vendor</label>
                    <select
                      value={vndId || options?.vendors[0]?.id || ''}
                      onChange={(e) => setVndId(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
                    >
                      {options?.vendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} {v.is_verified ? '' : '(Unverified)'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Category</label>
                    <select
                      value={formCat}
                      onChange={(e) => setFormCat(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
                    >
                      {['Travel', 'Meals', 'Software', 'Hardware', 'Consulting', 'Conference', 'Logistics'].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Amount (USD)</label>
                    <input
                      type="number"
                      min="1"
                      max="100000"
                      step="0.01"
                      required
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914] font-mono-tabular"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Approver</label>
                  <select
                    value={appId || options?.approvers[0]?.id || ''}
                    onChange={(e) => setAppId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
                  >
                    {options?.approvers.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.department})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Description</label>
                  <input
                    type="text"
                    required
                    value={desc}
                    onChange={(e) => setDesc(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={receipt} onChange={(e) => setReceipt(e.target.checked)} />
                    <span>Receipt attached</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={persistClaim} onChange={(e) => setPersistClaim(e.target.checked)} />
                    <span>Save claim to audit database</span>
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={predictMutation.isPending}
                  className="px-4 py-2 text-xs font-semibold rounded-md bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors"
                >
                  {predictMutation.isPending ? 'Scoring...' : 'Score Claim'}
                </button>

                {predictMutation.data && (
                  <div className="p-3 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#050914] text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <RiskBandCue
                        band={predictMutation.data.prediction.riskBand}
                        score={predictMutation.data.prediction.riskScore}
                      />
                      <span className="font-mono-tabular text-slate-500">{predictMutation.data.latencyMs} ms</span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">
                      {predictMutation.data.prediction.topReasons[0]?.summary}
                    </p>
                    {persistClaim && (
                      <Link
                        to={`/claims/${predictMutation.data.claim.id}`}
                        className="inline-block text-sky-600 dark:text-sky-400 font-medium hover:underline"
                      >
                        Open saved claim {predictMutation.data.claim.claimNumber}
                      </Link>
                    )}
                  </div>
                )}
              </form>
            )}

            {/* TAB 3: CSV Upload */}
            {intakeTab === 'csv' && (
              <div className="max-w-3xl space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Batch CSV Upload (Point-in-Time Scored)</h2>
                  <label className="inline-flex items-center gap-1.5 text-xs text-sky-600 dark:text-sky-400 cursor-pointer hover:underline">
                    <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Load .csv file</span>
                    <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} className="sr-only" />
                  </label>
                </div>
                <textarea
                  rows={6}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  disabled={!canUpload}
                  aria-label="CSV claim rows"
                  className="w-full p-2.5 text-xs font-mono-tabular rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#050914]"
                />
                {canUpload ? (
                  <button
                    type="button"
                    disabled={uploadMutation.isPending}
                    onClick={() => uploadMutation.mutate(csvText)}
                    className="px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors"
                  >
                    {uploadMutation.isPending ? 'Uploading & Scoring...' : 'Upload & Score Batch'}
                  </button>
                ) : (
                  <p className="text-xs text-slate-500">Batch upload requires Auditor, Finance Manager, or Admin role.</p>
                )}
                {uploadMutation.isError && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    {uploadMutation.error instanceof Error ? uploadMutation.error.message : 'Upload failed'}
                  </p>
                )}
                {uploadMutation.data && (
                  <p className="text-xs text-sky-600 dark:text-sky-400">
                    Scored and ingested {uploadMutation.data.uploadedCount} claims into the audit queue.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] p-1">
            {['ALL', 'High', 'Medium', 'Low'].map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => {
                  setBand(b);
                  setPage(1);
                }}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  band === b
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                {b === 'ALL' ? 'All Bands' : b}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
            className="px-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]"
          >
            <option value="ALL">All Categories</option>
            {['Travel', 'Meals', 'Software', 'Hardware', 'Consulting', 'Conference', 'Logistics'].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Sort claims"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326]"
          >
            <option value="priority">Sort: Priority (Expected Loss)</option>
            <option value="risk">Sort: Risk Score</option>
            <option value="amount">Sort: Claim Amount</option>
            <option value="recent">Sort: Most Recent</option>
          </select>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search claim, employee, vendor..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] focus-visible:outline-2 focus-visible:outline-sky-500"
          />
        </div>
      </div>

      {/* Claims Table */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1326] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">Claim #</th>
                <th className="py-3 px-4 font-medium">Employee · Vendor</th>
                <th className="py-3 px-4 font-medium">Category</th>
                <th className="py-3 px-4 font-medium text-right">Amount</th>
                <th className="py-3 px-4 font-medium text-right">Exp. Loss</th>
                <th className="py-3 px-4 font-medium">Risk Cue</th>
                <th className="py-3 px-4 font-medium">Top Reason</th>
                <th className="py-3 px-4 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    Loading scored claims...
                  </td>
                </tr>
              ) : !data?.items.length ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No claims matched your filters.
                  </td>
                </tr>
              ) : (
                data.items.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-4 font-mono-tabular whitespace-nowrap">
                      <Link to={`/claims/${c.id}`} className="font-semibold text-sky-600 dark:text-sky-400 hover:underline">
                        {c.claim_number}
                      </Link>
                      <div className="text-[11px] text-slate-500">{formatDateShort(c.submitted_at)}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium">{c.employee_name}</div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {c.vendor_name}
                        {c.sharedBankMatched ? ' · Shared bank hash' : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">{c.category}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular whitespace-nowrap">{formatCurrency(c.amount)}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular whitespace-nowrap">{formatCurrency(c.expected_loss)}</td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <RiskBandCue band={c.risk_band} score={c.risk_score} />
                    </td>
                    <td className="py-3 px-4 max-w-xs truncate text-slate-600 dark:text-slate-300">
                      {c.topReasons[0]?.summary || c.description}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <InvestigationStatusLabel status={c.investigation_status} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono-tabular">
            Showing page {page} of {totalPages} ({(data?.total || 0).toLocaleString()} claims)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </WorkspaceLayout>
  );
}
