# Architecture, Database, Security & API Specification

## 1. System Architecture
```
Browser SPA (React 19 + Vite + Tailwind v4 + Three.js + Recharts)
        │  HTTPS / HttpOnly Session Cookie + Bearer Token + X-Requested-With
        ▼
Express API Server (/api/v1/*) [server.ts]
  ├── Auth & RBAC Middleware [server/auth.ts] (scrypt, HMAC sessions, rate limits)
  ├── Security Module [server/security.ts] (env secrets, AES-256-GCM, CSV escaping)
  ├── ML Inference & Retraining Service [server/mlService.ts]
  └── Relational Persistence [server/db.ts] (SQLite WAL / PostgreSQL Docker target)
```

## 2. Database Schema (13 Core Tables)
1. `roles` (`id`, `name`, `description`)
2. `users` (`id`, `email`, `full_name`, `role_name`, `password_hash`, `is_active`, `must_change_password`)
3. `employees` (`id`, `name`, `department`, `role_title`, `bank_account_encrypted`, `bank_account_masked`, `bank_account_hash`, `tenure_days`)
4. `vendors` (`id`, `name`, `category`, `country`, `is_verified`, `created_at_day`, `bank_account_encrypted`, `bank_account_masked`, `bank_account_hash`)
5. `approvers` (`id`, `name`, `department`, `approval_limit`)
6. `expense_policies` (`id`, `category`, `max_amount`, `auto_approve_limit`, `requires_receipt_above`)
7. `expense_claims` (`id`, `claim_number`, `employee_id`, `vendor_id`, `approver_id`, `policy_id`, `category`, `amount`, `submitted_at`, `exact_hash`, `cluster_id`, `is_synthetic_fraud`, `split`)
8. `fraud_predictions` (`id`, `claim_id`, `model_version`, `risk_score`, `risk_band`, `uncalibrated_prob`, `expected_loss`, `priority_score`, `rule_score`, `duplicate_score`, `vendor_score`, `anomaly_score`, `supervised_score`, `graph_boost_score`, `top_reasons_json`, `attributions_json`)
9. `fraud_signals` (`id`, `claim_id`, `signal_code`)
10. `investigations` (`id`, `claim_id`, `status`, `assigned_to_user_id`, `notes`, `updated_by_user_id`, `updated_at`)
11. `auditor_feedback` (`id`, `claim_id`, `auditor_user_id`, `verified_label`, `decision_status`, `rationale`, `is_verified`, `used_in_retrain_version`)
12. `model_versions` (`id`, `version`, `trained_at`, `is_active`, `evaluation_json`, `created_by`)
13. `audit_logs` (`id`, `actor_user_id`, `actor_email`, `actor_role`, `action`, `target_type`, `target_id`, `details_json`, `created_at`)
14. `receipt_analyses` (`id`, `claim_id`, `file_name`, `mime_type`, `byte_size`, `sha256_hash`, `image_metadata_json`, `ocr_json`, `forensic_json`, `authenticity_assessment`, `ai_generated_score`, `tampering_score`)

## 3. API Endpoints (`/api/v1`)
- `GET /health`, `GET /auth/bootstrap-status`, `POST /auth/bootstrap`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- `GET /dashboard/summary`, `GET /dashboard/trends`
- `GET /claims`, `GET /claims/:id`, `POST /claims/analyze-receipt`, `POST /claims/upload`, `POST /predict`, `POST /batch-predict`
- `GET /duplicates`, `GET /vendors`, `GET /vendors/:id`, `GET /graph/relationships`
- `GET /investigations`, `GET /investigations/:id`, `PATCH /investigations/:id`
- `GET /feedback`, `POST /feedback`
- `GET /models/metrics`, `GET /models/info`, `PATCH /models/config`, `POST /models/retrain`
- `GET /reports/export`, `GET /audit-logs`, `GET /admin/users`, `POST /admin/users`, `PATCH /admin/users/:id`
