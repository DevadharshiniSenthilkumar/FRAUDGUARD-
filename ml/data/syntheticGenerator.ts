import crypto from 'node:crypto';
import type {
  ApproverEntity,
  DatasetQualityReport,
  EmployeeEntity,
  FraudPattern,
  PolicyEntity,
  SyntheticClaim,
  VendorEntity,
} from '../types.ts';

/**
 * Deterministic Mulberry32 PRNG so synthetic runs are 100% reproducible.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashBankAccount(accountNumber: string, bankHashKey: string): string {
  return crypto.createHmac('sha256', bankHashKey).update(accountNumber).digest('hex');
}

export function encryptField(plainText: string, fieldEncryptionKey: string): string {
  const key = crypto.createHash('sha256').update(fieldEncryptionKey).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function maskBankAccount(accountNumber: string): string {
  const clean = accountNumber.replace(/\s+/g, '');
  if (clean.length <= 4) return '****';
  return `•••• •••• ${clean.slice(-4)}`;
}

export function computeExactClaimHash(vendorId: string, amount: number, dayBucket: number, description: string): string {
  const normalized = `${vendorId}|${amount.toFixed(2)}|${dayBucket}|${description.trim().toLowerCase()}`;
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
}

const DEPARTMENTS = ['Engineering', 'Sales', 'Operations', 'Marketing', 'Finance', 'Research'];
const CATEGORIES = ['Travel', 'Meals', 'Software', 'Hardware', 'Consulting', 'Conference', 'Logistics'];

const FIRST_NAMES = [
  'Aarav', 'Maya', 'Liam', 'Priya', 'Noah', 'Elena', 'Ethan', 'Zara', 'Lucas', 'Ananya',
  'Owen', 'Nadia', 'Caleb', 'Sora', 'Julian', 'Kira', 'Mateo', 'Hannah', 'Devon', 'Talia',
];
const LAST_NAMES = [
  'Patel', 'Mercer', 'Chen', 'Okafor', 'Lindqvist', 'Rivera', 'Kowalski', 'Tanaka', 'Brooks', 'Nair',
  'Alvarez', 'Sato', 'Bennett', 'Das', 'Hoffman', 'Kim', 'Vargas', 'Morgan', 'Shah', 'Reyes',
];

const VENDOR_PREFIXES = [
  'Apex', 'Northstar', 'Meridian', 'CloudScale', 'Vanguard', 'Summit', 'Atlas', 'Cobalt', 'Horizon', 'Beacon',
  'Stratos', 'Keystone', 'Harbor', 'BlueLine', 'Granite', 'Vertex', 'Pinnacle', 'Canyon', 'Crest', 'Vector',
];
const VENDOR_SUFFIXES = [
  'Logistics', 'Advisory', 'Systems', 'Travel Group', 'Bistro', 'Consulting', 'Tech Supply', 'Cloud Services',
  'Aviation', 'Events', 'Partners', 'Solutions', 'Holdings', 'Freight',
];

const DESCRIPTIONS_BY_CATEGORY: Record<string, string[]> = {
  Travel: ['Client flight SFO-JFK', 'Regional rail pass Q3', 'Hotel stay 3 nights summit', 'Airport transfer & mileage'],
  Meals: ['Team working dinner', 'Partner lunch briefing', 'Prospect breakfast meeting', 'Late shift meal stipend'],
  Software: ['Annual analytics seat license', 'Cloud compute overage', 'API monitoring subscription', 'Design suite renewal'],
  Hardware: ['Developer workstation dock', 'Test rack SSD array', 'Conference room headset', 'Field tablet replacement'],
  Consulting: ['Security readiness review', 'Tax compliance advisory', 'Vendor onboarding audit', 'Architecture workshop'],
  Conference: ['AI Summit registration pass', 'Booth shipping & signage', 'Keynote speaker travel', 'Workshop materials'],
  Logistics: ['Express hardware courier', 'Trade show freight pallet', 'Warehouse cold-chain fee', 'Regional parcel batch'],
};

export interface GeneratedDataset {
  employees: EmployeeEntity[];
  vendors: VendorEntity[];
  approvers: ApproverEntity[];
  policies: PolicyEntity[];
  claims: SyntheticClaim[];
  qualityReport: DatasetQualityReport;
}

/**
 * Generates ~50,000 synthetic expense claims over an 18-month timeline with
 * fixed seed (default 42), 3-5% fraud rate, 8 realistic fraud patterns,
 * legitimate look-alikes, label noise, and cluster-aware chronological splits.
 */
export function generateSyntheticDataset(options: {
  totalClaims?: number;
  seed?: number;
  fieldEncryptionKey: string;
  bankHashKey: string;
}): GeneratedDataset {
  const totalClaims = options.totalClaims ?? 50000;
  const seed = options.seed ?? 42;
  const rng = createSeededRng(seed);

  const policies: PolicyEntity[] = [
    { id: 'pol_travel', category: 'Travel', maxAmount: 2400, autoApproveLimit: 500, requiresReceiptAbove: 75 },
    { id: 'pol_meals', category: 'Meals', maxAmount: 350, autoApproveLimit: 120, requiresReceiptAbove: 25 },
    { id: 'pol_software', category: 'Software', maxAmount: 1800, autoApproveLimit: 500, requiresReceiptAbove: 50 },
    { id: 'pol_hardware', category: 'Hardware', maxAmount: 3200, autoApproveLimit: 1000, requiresReceiptAbove: 50 },
    { id: 'pol_consulting', category: 'Consulting', maxAmount: 4500, autoApproveLimit: 1000, requiresReceiptAbove: 100 },
    { id: 'pol_conference', category: 'Conference', maxAmount: 2200, autoApproveLimit: 500, requiresReceiptAbove: 75 },
    { id: 'pol_logistics', category: 'Logistics', maxAmount: 1600, autoApproveLimit: 500, requiresReceiptAbove: 50 },
  ];
  const policyByCategory = new Map(policies.map((p) => [p.category, p]));

  const approvers: ApproverEntity[] = Array.from({ length: 48 }, (_, i) => ({
    id: `app_${String(i + 1).padStart(3, '0')}`,
    name: `${FIRST_NAMES[(i * 3) % FIRST_NAMES.length]} ${LAST_NAMES[(i * 5 + 2) % LAST_NAMES.length]}`,
    department: DEPARTMENTS[i % DEPARTMENTS.length],
    approvalLimit: i % 5 === 0 ? 10000 : 3500,
  }));

  const employees: EmployeeEntity[] = Array.from({ length: 600 }, (_, i) => {
    const acctRaw = `4091${String(10000000 + Math.floor(rng() * 89999999))}`;
    return {
      id: `emp_${String(i + 1).padStart(4, '0')}`,
      name: `${FIRST_NAMES[i % FIRST_NAMES.length]} ${LAST_NAMES[(i * 7 + 3) % LAST_NAMES.length]}`,
      department: DEPARTMENTS[i % DEPARTMENTS.length],
      roleTitle: i % 10 === 0 ? 'Principal Lead' : i % 3 === 0 ? 'Account Executive' : 'Senior Analyst',
      bankAccountEncrypted: encryptField(acctRaw, options.fieldEncryptionKey),
      bankAccountMasked: maskBankAccount(acctRaw),
      bankAccountHash: hashBankAccount(acctRaw, options.bankHashKey),
      tenureDays: 90 + Math.floor(rng() * 1800),
    };
  });

  // Create 200 vendors; last 18 are unverified/newly formed shell-like vendors (some legitimate startups, some ghost vendors)
  const vendors: VendorEntity[] = Array.from({ length: 200 }, (_, i) => {
    const isGhostCandidate = i >= 182;
    const isSharedBankRigged = i >= 192; // 8 vendors share a bank account with an employee
    const linkedEmp = employees[(i * 11) % employees.length];
    const acctRaw = isSharedBankRigged
      ? `SHARED-${linkedEmp.id}` // deterministic marker hashed only via bankHashKey below
      : `8820${String(10000000 + Math.floor(rng() * 89999999))}`;

    const bankHash = isSharedBankRigged
      ? linkedEmp.bankAccountHash
      : hashBankAccount(acctRaw, options.bankHashKey);

    const bankMasked = isSharedBankRigged
      ? linkedEmp.bankAccountMasked
      : maskBankAccount(acctRaw);

    return {
      id: `vnd_${String(i + 1).padStart(4, '0')}`,
      name: `${VENDOR_PREFIXES[i % VENDOR_PREFIXES.length]} ${VENDOR_SUFFIXES[(i * 3) % VENDOR_SUFFIXES.length]} ${i >= 180 ? 'LLC' : ''}`.trim(),
      category: CATEGORIES[i % CATEGORIES.length],
      country: i % 12 === 0 ? 'UK' : i % 15 === 0 ? 'SG' : 'US',
      isVerified: !isGhostCandidate,
      createdAtDay: isGhostCandidate ? Math.floor(380 + rng() * 150) : Math.floor(rng() * 120),
      bankAccountEncrypted: encryptField(isSharedBankRigged ? 'COLLUSION-LINKED' : acctRaw, options.fieldEncryptionKey),
      bankAccountMasked: bankMasked,
      bankAccountHash: bankHash,
    };
  });

  const epochStartMs = Date.UTC(2025, 4, 1, 8, 0, 0); // May 1, 2025
  const totalSpanDays = 540; // ~18 months
  const claims: SyntheticClaim[] = [];

  let exactDuplicateClusters = 0;
  let fuzzyDuplicatePairs = 0;
  let lookAlikeCount = 0;
  let labelNoiseCount = 0;
  let missingReceiptCount = 0;
  const patternBreakdown: Record<FraudPattern, number> = {
    legitimate: 0,
    duplicate: 0,
    inflated_amount: 0,
    round_number: 0,
    ghost_vendor: 0,
    split_billing: 0,
    collusion: 0,
    weekend_claim: 0,
    shared_bank: 0,
  };

  // Reserve ~1,100 claims for paired duplicate/split clusters (~550 clusters of 2-3 claims)
  const baseCount = totalClaims - 1100;

  for (let i = 0; i < baseCount; i++) {
    const progress = i / baseCount;
    const dayOffset = progress * totalSpanDays;
    // Skew business hours, with occasional weekend/night
    const hour = rng() < 0.08 ? Math.floor(rng() * 5) + 22 : Math.floor(8 + rng() * 10);
    const minute = Math.floor(rng() * 60);
    const submittedEpochMs = epochStartMs + Math.floor(dayOffset) * 86400000 + (hour % 24) * 3600000 + minute * 60000;
    const submittedDate = new Date(submittedEpochMs);
    const isWeekend = submittedDate.getUTCDay() === 0 || submittedDate.getUTCDay() === 6;

    const employee = employees[Math.floor(rng() * employees.length)];
    const category = CATEGORIES[Math.floor(rng() * CATEGORIES.length)];
    const policy = policyByCategory.get(category)!;
    // Pick vendor matching category usually
    const vendorPool = vendors.filter((v) => v.isVerified && v.category === category);
    let vendor = vendorPool.length > 0 ? vendorPool[Math.floor(rng() * vendorPool.length)] : vendors[Math.floor(rng() * 180)];
    let approver = approvers[Math.floor(rng() * approvers.length)];

    // Log-normal baseline legitimate amount inside policy
    const z = Math.sqrt(-2 * Math.log(Math.max(1e-6, rng()))) * Math.cos(2 * Math.PI * rng());
    let amount = Math.max(18, Math.round((policy.maxAmount * 0.24 * Math.exp(0.48 * z)) * 100) / 100);
    amount = Math.min(amount, policy.maxAmount * 0.94);

    const descChoices = DESCRIPTIONS_BY_CATEGORY[category];
    let description = descChoices[Math.floor(rng() * descChoices.length)];
    let receiptAttached = amount > policy.requiresReceiptAbove ? rng() > 0.025 : rng() > 0.15;

    let pattern: FraudPattern = 'legitimate';
    let isFraud = 0;
    let isLookAlike = false;

    const roll = rng();
    // ~2.4% single-claim fraud patterns (duplicates & split billing add ~1.6% -> ~4.0% total)
    if (roll < 0.024) {
      isFraud = 1;
      const typeRoll = rng();
      if (typeRoll < 0.18) {
        pattern = 'inflated_amount';
        amount = Math.round((policy.maxAmount * (1.35 + rng() * 0.9)) * 100) / 100;
        receiptAttached = rng() > 0.45;
      } else if (typeRoll < 0.32) {
        pattern = 'round_number';
        const roundChoices = [500, 750, 1000, 1200, 1500, 2000, 2500];
        amount = roundChoices[Math.floor(rng() * roundChoices.length)];
        receiptAttached = rng() > 0.45;
      } else if (typeRoll < 0.48) {
        pattern = 'ghost_vendor';
        const ghostPool = vendors.slice(182, 192);
        vendor = ghostPool[Math.floor(rng() * ghostPool.length)];
        amount = Math.round((520 + rng() * 1450) * 100) / 100;
        receiptAttached = rng() > 0.5;
      } else if (typeRoll < 0.68) {
        pattern = 'collusion';
        // Pin a favorite approver and submit consistently just below auto-approve limit
        approver = approvers[parseInt(employee.id.slice(4), 10) % approvers.length];
        amount = Math.round((policy.autoApproveLimit * (0.91 + rng() * 0.08)) * 100) / 100;
      } else if (typeRoll < 0.82) {
        pattern = 'weekend_claim';
        const shiftToSat = (6 - submittedDate.getUTCDay() + 7) % 7;
        const weekendMs = submittedEpochMs + shiftToSat * 86400000;
        amount = Math.round((340 + rng() * 880) * 100) / 100;
        claims.push(buildClaimRecord(claims.length, employee, vendor, approver, policy, category, amount, weekendMs, description + ' (expedited)', receiptAttached, `cl_${i}`, 1, 'weekend_claim', false));
        patternBreakdown.weekend_claim++;
        if (!receiptAttached) missingReceiptCount++;
        continue;
      } else {
        pattern = 'shared_bank';
        const sharedPool = vendors.slice(192);
        vendor = sharedPool[Math.floor(rng() * sharedPool.length)];
        const matchedEmpIdx = (vendors.indexOf(vendor) * 11) % employees.length;
        const riggedEmp = employees[matchedEmpIdx];
        amount = Math.round((680 + rng() * 1350) * 100) / 100;
        claims.push(buildClaimRecord(claims.length, riggedEmp, vendor, approver, policy, category, amount, submittedEpochMs, description, receiptAttached, `cl_${i}`, 1, 'shared_bank', false));
        patternBreakdown.shared_bank++;
        if (!receiptAttached) missingReceiptCount++;
        continue;
      }
    } else if (roll < 0.068) {
      // Legitimate look-alikes (~4.4% of claims mimic suspicious traits)
      isLookAlike = true;
      lookAlikeCount++;
      const mimic = rng();
      if (mimic < 0.35) {
        amount = [500, 1000, 1500][Math.floor(rng() * 3)];
      } else if (mimic < 0.65 && isWeekend) {
        description = 'Weekend regional customer summit flight';
      } else {
        amount = Math.round((policy.autoApproveLimit * 0.94) * 100) / 100;
      }
    }

    // Inject subtle ~0.35% label noise so fraud is non-trivial without dominating top-10% ceiling
    if (rng() < 0.0035) {
      isFraud = isFraud === 1 ? 0 : 1;
      labelNoiseCount++;
    }

    if (!receiptAttached) missingReceiptCount++;
    patternBreakdown[pattern]++;

    claims.push(
      buildClaimRecord(
        claims.length,
        employee,
        vendor,
        approver,
        policy,
        category,
        amount,
        submittedEpochMs,
        description,
        receiptAttached,
        `cl_${i}`,
        isFraud,
        pattern,
        isLookAlike
      )
    );
  }

  // Inject ~550 duplicate and split-billing clusters (2 claims per cluster = 1,100 claims)
  // Each cluster shares ONE clusterId and sits cleanly inside one time bucket so train/val/test never leak clusters!
  const clusterCount = 550;
  for (let c = 0; c < clusterCount; c++) {
    const progress = (c + 0.5) / clusterCount;
    // Avoid split boundary lines at 0.70 and 0.85
    const safeProgress = Math.abs(progress - 0.7) < 0.02 ? 0.67 : Math.abs(progress - 0.85) < 0.02 ? 0.82 : progress;
    const baseDay = Math.floor(safeProgress * (totalSpanDays - 4));
    const baseMs = epochStartMs + baseDay * 86400000 + 10 * 3600000;

    const employee = employees[Math.floor(rng() * employees.length)];
    const category = CATEGORIES[Math.floor(rng() * CATEGORIES.length)];
    const policy = policyByCategory.get(category)!;
    const vendor = vendors[Math.floor(rng() * 180)];
    const approver = approvers[Math.floor(rng() * approvers.length)];
    const clusterId = `dup_cluster_${c}`;

    if (c % 2 === 0) {
      // Exact or fuzzy duplicate claim (1 legitimate original + 1 fraudulent repeat)
      const amount = Math.round((190 + rng() * 640) * 100) / 100;
      const baseDesc = DESCRIPTIONS_BY_CATEGORY[category][0];
      const isFuzzy = c % 4 === 2;
      const repeatDesc = isFuzzy ? `${baseDesc} - invoice copy` : baseDesc;
      const repeatAmount = isFuzzy ? Math.round((amount + 0.5) * 100) / 100 : amount;
      const repeatMs = baseMs + (isFuzzy ? 36 * 3600000 : 18 * 3600000);

      claims.push(buildClaimRecord(claims.length, employee, vendor, approver, policy, category, amount, baseMs, baseDesc, true, clusterId, 0, 'legitimate', false));
      claims.push(buildClaimRecord(claims.length, employee, vendor, approver, policy, category, repeatAmount, repeatMs, repeatDesc, true, clusterId, 1, 'duplicate', false));
      patternBreakdown.legitimate++;
      patternBreakdown.duplicate++;
      if (isFuzzy) fuzzyDuplicatePairs++;
      else exactDuplicateClusters++;
    } else {
      // Split billing: two claims just under auto-approve limit within 12 hours
      const splitAmt1 = Math.round((policy.autoApproveLimit * (0.87 + rng() * 0.11)) * 100) / 100;
      const splitAmt2 = Math.round((policy.autoApproveLimit * (0.86 + rng() * 0.11)) * 100) / 100;
      const desc = DESCRIPTIONS_BY_CATEGORY[category][1];
      claims.push(buildClaimRecord(claims.length, employee, vendor, approver, policy, category, splitAmt1, baseMs, `${desc} part A`, true, clusterId, 1, 'split_billing', false));
      claims.push(buildClaimRecord(claims.length, employee, vendor, approver, policy, category, splitAmt2, baseMs + 5 * 3600000, `${desc} part B`, true, clusterId, 1, 'split_billing', false));
      patternBreakdown.split_billing += 2;
    }
  }

  // Chronological sort (mandatory before point-in-time feature extraction!)
  claims.sort((a, b) => a.submittedEpochMs - b.submittedEpochMs);

  // Assign chronological 70% / 15% / 15% split while keeping clusterIds atomic!
  const trainCutMs = claims[Math.floor(claims.length * 0.7)].submittedEpochMs;
  const valCutMs = claims[Math.floor(claims.length * 0.85)].submittedEpochMs;
  const clusterSplit = new Map<string, 'train' | 'val' | 'test'>();

  let trainCount = 0;
  let valCount = 0;
  let testCount = 0;
  let trainFraud = 0;
  let valFraud = 0;
  let testFraud = 0;

  for (let i = 0; i < claims.length; i++) {
    const c = claims[i];
    c.claimNumber = `CLM-${String(i + 1).padStart(6, '0')}`;
    let split = clusterSplit.get(c.clusterId);
    if (!split) {
      if (c.submittedEpochMs <= trainCutMs) split = 'train';
      else if (c.submittedEpochMs <= valCutMs) split = 'val';
      else split = 'test';
      clusterSplit.set(c.clusterId, split);
    }
    c.split = split;
    if (split === 'train') {
      trainCount++;
      trainFraud += c.isSyntheticFraud;
    } else if (split === 'val') {
      valCount++;
      valFraud += c.isSyntheticFraud;
    } else {
      testCount++;
      testFraud += c.isSyntheticFraud;
    }
  }

  // Compute amount outliers via IQR
  const sortedAmounts = claims.map((c) => c.amount).sort((a, b) => a - b);
  const q1 = sortedAmounts[Math.floor(sortedAmounts.length * 0.25)];
  const q3 = sortedAmounts[Math.floor(sortedAmounts.length * 0.75)];
  const upperFence = q3 + 1.5 * (q3 - q1);
  const amountOutlierCount = claims.filter((c) => c.amount > upperFence).length;
  const totalFraud = trainFraud + valFraud + testFraud;

  const qualityReport: DatasetQualityReport = {
    totalClaims: claims.length,
    trainCount,
    valCount,
    testCount,
    overallFraudRate: totalFraud / claims.length,
    trainFraudRate: trainFraud / Math.max(1, trainCount),
    valFraudRate: valFraud / Math.max(1, valCount),
    testFraudRate: testFraud / Math.max(1, testCount),
    missingReceiptCount,
    exactDuplicateClusters,
    fuzzyDuplicatePairs,
    amountOutlierCount,
    lookAlikeCount,
    labelNoiseCount,
    patternBreakdown,
    sourceAndLicense:
      '100% Synthetic Expense Dataset generated deterministically with Mulberry32 PRNG (seed=42) for educational capstone evaluation. Apache-2.0 License. Contains zero real employee or corporate PII.',
  };

  return { employees, vendors, approvers, policies, claims, qualityReport };
}

function buildClaimRecord(
  idx: number,
  employee: EmployeeEntity,
  vendor: VendorEntity,
  approver: ApproverEntity,
  policy: PolicyEntity,
  category: string,
  amount: number,
  submittedEpochMs: number,
  description: string,
  receiptAttached: boolean,
  clusterId: string,
  isSyntheticFraud: number,
  pattern: FraudPattern,
  isLookAlike: boolean
): SyntheticClaim {
  const dayBucket = Math.floor(submittedEpochMs / 86400000);
  return {
    id: `claim_${idx + 1}`,
    claimNumber: `CLM-${String(idx + 1).padStart(6, '0')}`,
    employeeId: employee.id,
    vendorId: vendor.id,
    approverId: approver.id,
    policyId: policy.id,
    category,
    amount,
    currency: 'USD',
    submittedAt: new Date(submittedEpochMs).toISOString(),
    submittedEpochMs,
    description,
    receiptAttached,
    exactHash: computeExactClaimHash(vendor.id, amount, dayBucket, description),
    clusterId,
    isSyntheticFraud,
    pattern,
    isLookAlike,
    split: 'train',
  };
}
