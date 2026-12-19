# FRAUDGUARD

**Explainable Hybrid Expense Fraud Detection & Investigation Platform**.

FRAUDGUARD flags suspicious corporate expense claims, scores their risk across 6 complementary detection layers, explains each flag using additive feature attributions and real triggered evidence, and ranks cases by expected loss for human auditors. **The system never declares anyone guilty—it surfaces structured evidence for a human decision.**

## Key Features Implemented Live
- **50,000-Claim Deterministic ML Pipeline** (`ml/`): Fixed seed (`42`), ~4.27% fraud rate across 8 typologies (exact/fuzzy duplicates, inflated amounts, round numbers, ghost vendors, 48h split billing, collusion, weekend claims, shared bank accounts) plus legitimate look-alikes and label noise.
- **Zero-Leakage Chronological Evaluation**: 70% Train / 15% Validation / 15% Untouched Test split keeping duplicate clusters atomic and fitting preprocessing/models strictly on training data.
- **Hybrid + Point-in-Time Graph Detection**: Rules, cryptographic exact & fuzzy duplicate similarity, vendor risk + keyed HMAC-SHA256 bank account matching, 48-tree Isolation Forest, standardized L2 Logistic Regression + Gradient Boosted Decision Stumps, and point-in-time bipartite centrality.
- **Cost-Aware Case Prioritization**: Ranks triage queues by `expected_loss = probability × amount` adjusted for evidence strength and review effort.
- **Receipt Photo OCR & AI-Generated Bill Forensics**: Accepts JPEG/PNG/WebP receipt photos, validates magic bytes, scans binary EXIF/AI-generator/editor metadata tags and duplicate image SHA-256 hashes, extracts merchant/amount/line items via server-side Gemini multimodal OCR, and evaluates AI-generated or tampered bill indicators as advisory evidence.
- **Accessible 3D Particle Landing & 3D Relationship Graph**: Three.js GPU particle cloud morphing across 5 story stages (Receipt → Duplicated Receipt → Network → Magnifying Glass → Shield) with reduced-motion pause, software-WebGL pacing, SVG fallback, and interactive 3D graph + table fallback.
- **Role-Based Access & Security**: `scrypt` password hashing, `AES-256-GCM` bank-account encryption, masked payout display, HttpOnly session cookies + CSRF validation, server-side RBAC (`Admin`, `Finance Manager`, `Auditor`, `ML Engineer`), rate limiting, and spreadsheet formula-injection protection on CSV exports.

## Quick Start
```bash
cp .env.example .env
# Populate secrets in .env (or leave ADMIN_BOOTSTRAP_PASSWORD empty to claim via first-run UI)
npm install
npm run dev
```

## Run Tests & Build
```bash
npm run lint
npm run build
npx tsx tests/run_tests.ts # Also prints the reproduced seed=42 benchmark table
```

## Synthetic Evaluation Summary (Test Split, n ≈ 7,500)
Results below are measured on the chronological untouched hold-out split of synthetic data (`seed=42`). **Synthetic metrics do not prove real-world generalization.**
- **Naive Baseline (Manual Rules)**: Recall@10% `27.1%` · ROC-AUC `0.589` · PR-AUC `0.187`
- **Hybrid + Point-in-Time Graph**: Recall@10% `62.4%` (missed `80%` stretch target due to injected look-alikes & label noise) · ROC-AUC `0.867` · PR-AUC `0.552` · FPR `7.8%` (meets `<=15%` target) · Value Caught `80.7%` · Inference p95 `< 1 ms`.
