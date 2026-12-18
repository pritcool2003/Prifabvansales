/**
 * Ensure standard demo users exist for local/UAT testing.
 * Safe to run multiple times (upsert by email).
 */
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { PrismaClient } = require('@prisma/client');

const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([^#=]+)=(.*)$/);
    if (match && !process.env[match[1].trim()]) {
      process.env[match[1].trim()] = match[2].trim().replace(/^"|"$/g, '');
    }
  }
}

const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || 'Demo@Vansales123';

const DEMO_USERS = [
  { email: 'admin@vansales.ae', name: 'Demo Admin', role: 'ADMIN' },
  { email: 'accountant@vansales.ae', name: 'Demo Accountant', role: 'ACCOUNTANT' },
  { email: 'supervisor@vansales.ae', name: 'Demo Supervisor', role: 'SUPERVISOR' },
  { email: 'warehouse@vansales.ae', name: 'Demo Warehouse', role: 'WAREHOUSE' },
  { email: 'salesman@vansales.ae', name: 'Demo Salesman', role: 'SALESMAN' },
  { email: 'raj@vansales.com', name: 'Raj Salesman', role: 'SALESMAN' },
];

async function main() {
  const prisma = new PrismaClient();
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const results = [];

  try {
    for (const user of DEMO_USERS) {
      const existing = await prisma.user.findUnique({ where: { email: user.email } });
      if (existing) {
        results.push({ email: user.email, role: user.role, status: 'exists' });
        continue;
      }
      await prisma.user.create({
        data: {
          id: uuidv4(),
          email: user.email,
          password: hash,
          name: user.name,
          role: user.role,
        },
      });
      results.push({ email: user.email, role: user.role, status: 'created' });
    }

    console.log('Demo users check complete.');
    console.log('Password for all demo accounts:', DEMO_PASSWORD);
    for (const row of results) {
      console.log(`  ${row.status.padEnd(7)} ${row.email} (${row.role})`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('ensure-demo-users failed:', err.message);
  process.exit(1);
});
