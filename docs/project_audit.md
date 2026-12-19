# FRAUDGUARD Repository Audit

Date: 2026-12-17
Auditor: Capstone Engineering Team

## 1. Initial Repository State
Upon initial inspection, the workspace contained a clean Vite + React 19 + TypeScript + Tailwind CSS v4 starter template (`package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/App.tsx`, `src/main.tsx`, `src/index.css`, `.env.example`, `.gitignore`, `metadata.json`).

### Done at Audit Time
- Frontend build toolchain (`vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `typescript`) present.
- UI motion direction defined for the dark-navy particle landing page.

### Missing at Audit Time
- Git repository initialization, `.pre-commit-config.yaml` (gitleaks), and GitHub Actions CI (`.github/workflows/ci.yml`).
- Synthetic 50,000-claim generator with time-split leakage controls and point-in-time feature extraction.
- ML detection layers (rule engine, exact/fuzzy duplicates, vendor risk, Isolation Forest, supervised classifiers, graph features, fusion scoring, SHAP-style local/global explanations, and baseline comparison evaluation).
- Database schema, Argon2id/scrypt password hashing, field encryption, keyed bank-account hashing, RBAC, and `/api/v1/*` backend endpoints.
- All 13 frontend pages (3D particle landing page, login, dashboard, claims, claim detail & investigation, duplicates, vendors, 3D relationship graph, explanations, reports, model performance, feedback, administration).
- Project documentation (`docs/`), `docker-compose.yml`, and `README.md`.

### Broken / Environment Constraints Noted
- This container runs **Node.js v22.24.0** (with built-in `node:sqlite`) and **Python 3.11.2 stdlib** (without `pip`, `docker`, `psql`, or `gh` CLI installed inside the sandbox).
- **Architectural Resolution**:
  1. The live, interactive full-stack application on **port 3000** runs via Express + TypeScript (`server.ts`) backed by persistent SQLite (`node:sqlite`) and a real, zero-mock TypeScript ML engine executing all 6 model comparisons on 50,000 synthetic claims with point-in-time features, Isolation Forest, Logistic Regression + Boosted Decision Stumps, Graph centrality features, and additive feature attributions.
  2. The full **Docker Compose + FastAPI + PostgreSQL + Python ML** reference architecture (`backend/`, `ml/`, `docker-compose.yml`, `.github/workflows/ci.yml`) is scaffolded cleanly alongside the live server for local container execution and GitHub CI.
  3. Remote GitHub push (`https://github.com/DevadharshiniSenthilkumar/AI-EDUCATOR-FRAUDGUARD.git`) and cloud deployment to Render/Railway/Vercel require external credentials/network outside this sandbox and are marked **Pending External Execution**.
