const { spawnSync } = require('child_process');
const commands = [
  ['node', ['--check', 'server/index.js']],
  ['npm', ['run', 'typecheck']],
  ['npm', ['run', 'typecheck:mobile']],
  ['npm', ['run', 'test:security']],
  ['npm', ['run', 'build']],
];
for (const [command, args] of commands) {
  console.log(`\n> ${command} ${args.join(' ')}`);
  const result = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', [command, ...args].join(' ')], { stdio: 'inherit' })
    : spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log('\nRelease candidate local gate passed.');