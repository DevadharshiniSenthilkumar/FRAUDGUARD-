import assert from 'node:assert/strict';
import { generateSyntheticDataset, hashBankAccount, maskBankAccount } from '../ml/data/syntheticGenerator.ts';
import { trainAndEvaluateEngine } from '../ml/evaluation/evaluator.ts';
import { extractBinaryImageMetadata, validateReceiptImageBuffer } from '../server/receiptForensics.ts';
import { hashPassword, sanitizeCsvCell, verifyPassword } from '../server/security.ts';

function buildMinimalPngBuffer(extraText: string): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(1024, 8);
  ihdr.writeUInt32BE(1536, 12);
  const textPayload = Buffer.from(`Software\0${extraText}`, 'latin1');
  const textChunk = Buffer.alloc(12 + textPayload.length);
  textChunk.writeUInt32BE(textPayload.length, 0);
  textChunk.write('tEXt', 4, 'ascii');
  textPayload.copy(textChunk, 8);
  return Buffer.concat([sig, ihdr, textChunk, Buffer.alloc(32)]);
}

function runTests() {
  console.log('1. Testing password hashing & verification...');
  const pwHash = hashPassword('StrongAuditPass!2026');
  assert.equal(verifyPassword('StrongAuditPass!2026', pwHash), true);
  assert.equal(verifyPassword('WrongPassword', pwHash), false);

  console.log('2. Testing keyed bank hashing & masking...');
  const h1 = hashBankAccount('409112345678', 'secret-bank-key');
  const h2 = hashBankAccount('409112345678', 'secret-bank-key');
  const h3 = hashBankAccount('409112345678', 'different-key');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(maskBankAccount('409112345678'), '•••• •••• 5678');

  console.log('3. Testing CSV formula injection sanitization...');
  assert.equal(sanitizeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(sanitizeCsvCell('+SUM(A1:A2)'), '\'+SUM(A1:A2)');
  assert.equal(sanitizeCsvCell('-100'), '\'-100');
  assert.equal(sanitizeCsvCell('@HYPERLINK("http://x")'), `"'@HYPERLINK(""http://x"")"`);
  assert.equal(sanitizeCsvCell('Normal Travel'), 'Normal Travel');

  console.log('4. Testing receipt photo magic-byte validation & binary AI/EXIF scanner...');
  const fakeJpeg = Buffer.from('NOT_A_JPEG_FILE_AT_ALL_000000000000000000000000000000000000000000000');
  assert.equal(validateReceiptImageBuffer(fakeJpeg, 'image/jpeg').valid, false);
  const pngWithAiTag = buildMinimalPngBuffer('Generated with ComfyUI & Adobe Photoshop');
  assert.equal(validateReceiptImageBuffer(pngWithAiTag, 'image/png').valid, true);
  assert.equal(validateReceiptImageBuffer(pngWithAiTag, 'image/jpeg').valid, false);
  const meta = extractBinaryImageMetadata(pngWithAiTag, 'image/png');
  assert.equal(meta.width, 1024);
  assert.equal(meta.height, 1536);
  assert.ok(meta.aiGeneratorTags.includes('ComfyUI'));
  assert.ok(meta.softwareTags.includes('Adobe Photoshop'));

  console.log('5. Testing 50,000-claim synthetic generator & cluster split integrity...');
  const ds = generateSyntheticDataset({
    totalClaims: 50000,
    seed: 42,
    fieldEncryptionKey: 'unit-test-field-key',
    bankHashKey: 'unit-test-bank-key',
  });
  assert.equal(ds.claims.length, 50000);
  assert.ok(ds.qualityReport.overallFraudRate >= 0.03 && ds.qualityReport.overallFraudRate <= 0.055);

  const clusterSplits = new Map<string, Set<string>>();
  for (const c of ds.claims) {
    const s = clusterSplits.get(c.clusterId) ?? new Set<string>();
    s.add(c.split);
    clusterSplits.set(c.clusterId, s);
  }
  for (const [cid, splits] of clusterSplits.entries()) {
    assert.equal(splits.size, 1, `Cluster ${cid} leaked across multiple time splits`);
  }

  console.log('6. Testing chronological ML training & hold-out benchmark progression...');
  const trained = trainAndEvaluateEngine({
    claims: ds.claims,
    employees: ds.employees,
    vendors: ds.vendors,
    policies: ds.policies,
    qualityReport: ds.qualityReport,
  });

  const naive = trained.evaluation.benchmarks[0];
  const hybridGraph = trained.evaluation.benchmarks[trained.evaluation.benchmarks.length - 1];
  assert.ok(hybridGraph.recallAtTop10 > naive.recallAtTop10, 'Hybrid+Graph must outperform naive baseline on Recall@10%');
  assert.ok(hybridGraph.prAuc > naive.prAuc, 'Hybrid+Graph must outperform naive baseline on PR-AUC');
  assert.ok(hybridGraph.p95LatencyMs < 200, 'Per-claim inference p95 must stay under 200 ms');

  console.log('All FRAUDGUARD unit & ML evaluation tests passed.');
}

runTests();
