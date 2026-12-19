# Deployment Comparison, Testing Report & User Manual

## 1. Cloud Hosting Comparison (Price & Free-Tier Limits)
| Platform | Free / Starter Tier | Always-On / Sleep Behavior | Postgres & Storage | Fit for FRAUDGUARD |
| :--- | :--- | :--- | :--- | :--- |
| **Render** | Free Web Service ($0/mo, 750 hrs); Paid Starter $7/mo. | Free web services spin down after 15m idle (~30-50s cold start). | Free Postgres expires after 30 days; Starter DB $7/mo. | Good for full-stack Docker Compose / FastAPI; requires paid tier for persistent DB. |
| **Railway** | Trial ($5 one-time credit), Hobby $5/mo + usage. | No sleep on Hobby plan; fast container restarts. | Built-in managed Postgres billed by RAM/CPU/disk usage. | Strongest fit for multi-container Docker (`web` + `api` + `postgres`) with zero cold starts. |
| **Vercel** | Hobby $0/mo (serverless functions, 10s–60s timeout). | Serverless cold starts; no persistent local SQLite or long ML training jobs. | Requires external managed DB (Neon/Supabase/Cloud SQL). | Great for static React SPA frontend paired with Railway/Render backend. |

**Recommendation**: Host the Vite React frontend on Vercel (or unified Node/Express container on Railway Hobby $5/mo) with managed PostgreSQL when moving beyond local Docker Compose.

## 2. Automated Verification Status
- `npm run lint` (`tsc --noEmit`): Verified cleanly.
- `npm run build` (`vite build` + `esbuild server.ts`): Verified cleanly.
- `npx tsx tests/run_tests.ts`: Verifies scrypt auth, HMAC bank matching, CSV formula injection protection, 50k cluster-preserving split integrity, and real test-set ML metrics.

## 3. Concise User Manual
1. **First Launch (`/login`)**: Set your administrator password (and optionally create the 4 role demo accounts) in the Initial Workspace Setup screen, or configure `ADMIN_BOOTSTRAP_PASSWORD` in `.env`.
2. **Triage (`/dashboard`, `/claims`)**: Inspect the priority queue ordered by `expected_loss`, filter by risk band, or upload a CSV batch to score new claims live.
3. **Investigate (`/claims/:id`, `/investigations`)**: Inspect the top 3 evidence-backed reasons, additive local attributions, and masked payout links. Record notes and set status (`open`, `in_review`, `info_requested`, `confirmed_fraud`, `false_positive`, `pending`, `closed`).
4. **Network & Vendors (`/graph`, `/vendors`, `/duplicates`)**: Explore shared-bank and collusion links in 3D or Table View.
5. **Retrain & Export (`/feedback`, `/models`, `/reports`)**: ML Engineers can tune fusion weights and retrain on verified auditor labels; managers can export formula-safe CSVs and PDF executive briefs.

## 4. Pending External Actions (Outside Sandbox)
- Git push to `https://github.com/DevadharshiniSenthilkumar/AI-EDUCATOR-FRAUDGUARD.git` (requires local GitHub CLI/credentials).
- Live cloud deployment on Railway/Render + Chrome Lighthouse verification on the public HTTPS URL.
