const db = require('../database');

async function seedDocumentSeries(options = {}) {
  const isApply = options.apply || process.argv.includes('--apply');
  const isDryRun = options.dryRun || process.argv.includes('--dry-run') || !isApply;
  const branch = options.branch || 'MAIN';

  console.log(`=== Document Series Seeding Script (${isApply ? 'APPLY MODE' : 'DRY RUN MODE'}, branch: ${branch}) ===\n`);

  // 1. VAN TRANSFERS (ST)
  const sampleTransfers = await db.prisma.vanTransfer.findMany({
    select: { id: true, transferNumber: true },
    take: 10,
    orderBy: { createdAt: 'desc' }
  });
  console.log('Sample van transfer numbers:', sampleTransfers.map((t) => t.transferNumber));

  const allTransfers = await db.prisma.vanTransfer.findMany({
    select: { transferNumber: true }
  });

  let maxST = 0;
  for (const t of allTransfers) {
    if (!t.transferNumber) continue;
    const match = String(t.transferNumber).match(/^ST-(\d+)$/i);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num > maxST) {
        maxST = num;
      }
    }
  }
  const nextNoST = maxST + 1;
  console.log(`MAX(transferNumber): ${maxST} -> Proposed 'ST' series nextNo: ${nextNoST}`);

  // 2. CUSTOMER CODES (CUST)
  const sampleCustomers = await db.prisma.customer.findMany({
    select: { id: true, customerCode: true },
    where: { customerCode: { not: null } },
    take: 10,
    orderBy: { createdAt: 'desc' }
  });
  console.log('\nSample customer codes:', sampleCustomers.map((c) => c.customerCode));

  const allCustomers = await db.prisma.customer.findMany({
    select: { customerCode: true }
  });

  let maxCUST = 0;
  for (const c of allCustomers) {
    if (!c.customerCode) continue;
    const match = String(c.customerCode).match(/^CUST-(\d{1,8})$/i);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num > maxCUST) {
        maxCUST = num;
      }
    }
  }
  const nextNoCUST = maxCUST + 1;
  console.log(`MAX(customerCode): ${maxCUST} -> Proposed 'CUST' series nextNo: ${nextNoCUST}`);

  if (isDryRun && !isApply) {
    console.log('\n[DRY RUN COMPLETE] No database writes were performed. Run with --apply to execute the backfill.');
    return { maxST, nextNoST, maxCUST, nextNoCUST, applied: false };
  }

  // 3. APPLY MODE (Idempotent Upsert)
  console.log(`\n[APPLY MODE] Writing DocumentSeries seed rows to database for branch '${branch}'...`);

  // Seed ST Series
  const existingST = await db.prisma.documentSeries.findUnique({
    where: { type_branch_active: { type: 'ST', branch, active: true } }
  });
  if (!existingST) {
    await db.prisma.documentSeries.create({
      data: { type: 'ST', branch, prefix: 'ST-', padding: 5, nextNo: nextNoST, active: true }
    });
    console.log(`Created DocumentSeries for 'ST' [branch: ${branch}]: prefix='ST-', padding=5, nextNo=${nextNoST}`);
  } else {
    const safeNextNo = Math.max(existingST.nextNo, nextNoST);
    await db.prisma.documentSeries.update({
      where: { id: existingST.id },
      data: { nextNo: safeNextNo }
    });
    console.log(`Updated DocumentSeries for 'ST' [branch: ${branch}]: nextNo=${safeNextNo} (was ${existingST.nextNo})`);
  }

  // Seed CUST Series
  const existingCUST = await db.prisma.documentSeries.findUnique({
    where: { type_branch_active: { type: 'CUST', branch, active: true } }
  });
  if (!existingCUST) {
    await db.prisma.documentSeries.create({
      data: { type: 'CUST', branch, prefix: 'CUST-', padding: 4, nextNo: nextNoCUST, active: true }
    });
    console.log(`Created DocumentSeries for 'CUST' [branch: ${branch}]: prefix='CUST-', padding=4, nextNo=${nextNoCUST}`);
  } else {
    const safeNextNo = Math.max(existingCUST.nextNo, nextNoCUST);
    await db.prisma.documentSeries.update({
      where: { id: existingCUST.id },
      data: { nextNo: safeNextNo }
    });
    console.log(`Updated DocumentSeries for 'CUST' [branch: ${branch}]: nextNo=${safeNextNo} (was ${existingCUST.nextNo})`);
  }

  console.log(`\n[APPLY COMPLETE] DocumentSeries rows successfully seeded/updated for branch '${branch}'.`);
  return { maxST, nextNoST, maxCUST, nextNoCUST, applied: true };
}

if (require.main === module) {
  seedDocumentSeries()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Seeding error:', err);
      process.exit(1);
    });
}

module.exports = { seedDocumentSeries };
