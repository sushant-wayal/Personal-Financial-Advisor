# Future Features & Enhancement Ideas

This document outlines high-impact feature ideas that build naturally on **North's** existing architecture—PostgreSQL/Prisma data models, deterministic-first parsing, Indian personal finance asset/liability tracking, Stock & IPO Intelligence, and the Gemini-powered Agentic Advisor—across both **Web (`app/`)** and **Mobile (`mobile/`)**.

---

## 1. Tax Planning & Compliance (India-Focused)

Since North already tracks `EPFAccount`, `PPFAccount`, `FDAccount`, `MutualFund`, `Stock`, `LoanLiability` (home/education), and `Transaction` records, it has most of the inputs needed for automated tax intelligence:

* **Old vs. New Tax Regime Comparator**: Automatically project annual tax liability under both regimes using tracked income, EPF/PPF contributions (80C), home loan interest/principal, and NPS/insurance transactions.
* **Capital Gains & Tax-Loss Harvesting**:
  * Track STCG vs. LTCG holding periods on `Stock` and `MutualFund` holdings (using `setupDate` and purchase/lot records).
  * Highlight opportunities before March 31 to harvest the ₹1.25L annual LTCG exemption or offset short-term losses.
* **Advance Tax & TDS Estimator**: Alert users ahead of quarterly advance tax deadlines (June 15, Sept 15, Dec 15, Mar 15) based on realized equity/IPO gains (`IpoApplicationRecord.realizedPnl`) and FD/other interest.

---

## 2. Smarter Ingestion & Automation

* **Bank Statement & CAS (PDF/CSV) Importer**:
  * Upload monthly bank statements (PDF/CSV) or NSDL/CDSL Consolidated Account Statements (CAS) to bulk-reconcile `Transaction`, `MutualFund`, and `Stock` holdings beyond email alerts.
  * Reuse `TransactionIngestionKey` to guarantee idempotency across email + statement overlap.
* **UPI & SMS Parsing (Mobile Companion)**:
  * On Android (`mobile/`), optionally parse bank/UPI SMS alerts locally on-device and push structured transactions to the backend, complementing Gmail sync.
* **Receipt OCR & Split Transactions**:
  * Snap or upload a bill/invoice photo (e.g., grocery + household items) using Gemini Vision and split a single `Transaction` across multiple `Category` buckets.
* **Smart Anomaly & Duplicate/Fee Alerts**:
  * Detect sudden subscription price hikes (`Subscription`), duplicate merchant charges on the same day, unexpected bank/credit-card fees, or missed salary credits.

---

## 3. Debt Payoff & Liability Optimization

North already models `LoanLiability`, `CreditCardLiability`, `BnplLiability`, and `BorrowedLiability` with interest rates and due dates:

* **Avalanche vs. Snowball Debt Payoff Planner**: Interactive simulator showing exact interest saved and debt-free dates when directing monthly surplus toward highest-APR debt (e.g., credit cards/BNPL) vs. smallest balance.
* **Credit Card Utilization & Bill-Cycle Optimizer**:
  * Track utilization per card, warn before `statementGenerationDay` if utilization exceeds 30%, and send push reminders before `paymentDueDay` to avoid interest and late fees.
* **Loan Prepayment Calculator**: Show how making 1 extra EMI per year or a lump-sum prepayment reduces tenure and total interest on `LoanLiability` (especially floating-rate home loans).

---

## 4. Portfolio, Stock & IPO Intelligence Upgrades

* **Mutual Fund Overlap & XIRR Engine**:
  * Compute true **XIRR** across SIPs, lump sums, FDs, RDs, PPF, and EPF—not just current worth vs. invested amount.
  * Analyze portfolio overlap across `MutualFund` schemes and flag over-diversification or sector concentration.
* **Automated Portfolio Rebalancing Alerts**:
  * Compare actual Equity / Debt / Gold weights across `Stock`, `MutualFund`, `FDAccount`, `PPFAccount`, `EPFAccount`, and `JewelleryAsset` against the user's `FinancialProfile` target (`stdEquityPct`, `stdDebtPct`, `stdGoldPct`) and suggest exact rebalance amounts.
* **Stock & IPO Watchlist + Price/GMP Alerts**:
  * Push notifications (via `expo-notifications`, already in `mobile/package.json`) when a tracked stock hits a `StockRecommendationItem` entry/stop-loss/target price, or when an `IpoListing` opens/closes or sees a sharp GMP/subscription spike.
* **Strategy Comparison & Walk-Forward Validation**:
  * Side-by-side comparison UI for `StockBacktestResult` runs (Sharpe, max drawdown, win rate, benchmark vs. Nifty 50).

---

## 5. Deeper Agentic AI & Proactive Coaching

* **Scheduled Weekly / Monthly Financial Briefings**:
  * A weekly digest summarizing burn rate, budget adherence, net worth delta, upcoming EMIs/subscriptions, and active `InvestmentSuggestion` or `IpoRecommendationRun` highlights.
* **Natural-Language "What-If" Life Scenarios**:
  * Ask the advisor *"What happens to my Emergency Fund and Goal timelines if I take a ₹15L car loan at 9%?"* and have it run deterministic projections using `FinancialProfile`, `Goal`, and `LoanLiability`.
* **Memory Management UI**:
  * A dedicated screen on Web and Mobile to view, edit, or expire entries stored in `AIMemory` and `MerchantCategoryMap`, giving the user full transparency and control over what the AI remembers.

---

## 6. Reliability, Privacy & UX Polish

* **Encrypted Backups & Portable Export**:
  * One-click export of full financial history (transactions, net worth snapshots, goals, investment history) to encrypted JSON or multi-sheet Excel/CSV.
* **Biometric App Lock & Privacy Mode**:
  * FaceID / Fingerprint lock on `mobile/` and a global "Hide Balances" toggle (blurring ₹ amounts) on both Web and Mobile for viewing in public.
* **Goal Milestone Celebrations & Gamification**:
  * Build on `investmentStreak` and `Goal.completedAt` with milestone badges (e.g., 3-month EF complete, 6-month EF complete, 12-cycle investment streak).
* **Offline-First Queue on Mobile**:
  * Cache recent dashboard/net-worth snapshots in `AsyncStorage` and queue manual transactions offline so they sync automatically when connectivity returns.
