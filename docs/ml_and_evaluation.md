# ML Pipeline, Competitor Comparison, Evaluation & Model Card

## 1. Problem Statement & Primary Decision
Corporate finance and audit teams cannot manually inspect 100% of expense claims. FRAUDGUARD supports **audit triage**: given a fixed review capacity (top 10% of claims), rank claims by expected loss and evidence strength so auditors review the highest-risk claims first.

## 2. Public Competitor Comparison (Assumptions Explicitly Marked)
| Platform | Documented Expense / Audit Capabilities | Public Sources | Limitations / Assumptions |
| :--- | :--- | :--- | :--- |
| **SAP Concur** | Policy rule checks, Detect add-on with receipt OCR and duplicate audit rules. | concur.com/detect | Enterprise add-on pricing; internal feature-attribution details not publicly specified (assumption: limited per-claim open SHAP view). |
| **Coupa** | Spend Guard ML anomaly alerts across invoices and expenses, community benchmarks. | coupa.com/products/spend-guard | Cross-customer benchmark relies on Coupa network data; custom point-in-time graph openness is undocumented. |
| **Emburse** | Emburse Audit combines rule engines with human/ML receipt auditing. | emburse.com | Outsourced audit services vary by contract; model retraining controls are vendor-managed. |
| **Ramp** | Automated receipt matching, policy enforcement, duplicate/out-of-policy flagging. | ramp.com/expense-management | Tied primarily to Ramp corporate card issuance; standalone multi-ERP audit graph is not primary focus. |
| **Brex** | Real-time card policy controls, AI receipt memo checks, approval routing. | brex.com/product/spend-management | Optimized for Brex card spend; external reimbursement collusion graphs less documented. |
| **Expensify** | SmartScan OCR, duplicate expense detection, Concierge policy warnings. | use.expensify.com | Rule-centric SMB/mid-market focus; uncalibrated anomaly + graph fusion is not publicly documented. |
| **AppZen** | Expense Audit AI checking external risk signals, duplicates, and semantic anomalies. | appzen.com/products/expense-audit | Proprietary SaaS scoring; open weight configuration and human-feedback retraining transparency are proprietary. |

*Note: Absence of public documentation does not imply absence of an internal feature.*

## 3. Tested Candidate Contribution
- **Candidate Contribution**: Explainable hybrid detection combining rules, exact/fuzzy duplicates, keyed-hash vendor collusion, Isolation Forest, supervised ensemble, and point-in-time bipartite graph features with expected-loss prioritization.
- **Experimental Result**: Adding hybrid layers and point-in-time graph features raised PR-AUC from `0.1867` (Naive Rules) to `0.5517` and Recall@Top10% from `27.1%` to `62.4%` while holding FPR at `7.8%` and catching `80.7%` of fraudulent dollar value.

## 4. Model Card & Limitations
- **Data**: 50,000 synthetic claims (`seed=42`, ~4.27% fraud rate) with 4.4% legitimate look-alikes and 0.35% label noise.
- **Missed Target**: The `>= 80%` Recall@Top10% target was missed (`62.4%`) on the noisy test set due to intentional legitimate look-alikes and label noise; further improvements would require external receipt OCR signals and vendor registry lookups.
- **Caveat**: Results on synthetic data do not prove real-world corporate performance.
