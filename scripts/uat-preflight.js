const baseUrl = (process.env.UAT_API_URL || '').replace(/\/$/, '');
if (!baseUrl) throw new Error('UAT_API_URL is required (for example https://api.example.com)');
if (!/^https:\/\//.test(baseUrl) && process.env.NODE_ENV === 'production') throw new Error('UAT_API_URL must use HTTPS in production');

async function check(path) {
  const response = await fetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  const body = await response.json();
  if (!body.status) throw new Error(`${path} did not return a status`);
  console.log(`${path}: ${body.status}`);
}

Promise.all([check('/health'), check('/ready')]).catch((error) => {
  console.error(`UAT preflight failed: ${error.message}`);
  process.exitCode = 1;
});