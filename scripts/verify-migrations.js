const { spawnSync } = require('child_process');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const result = spawnSync(command, ['prisma', 'migrate', 'status'], { stdio: 'inherit' });
if (result.error) throw new Error(`Unable to start Prisma: ${result.error.message}`);
process.exit(result.status || 0);