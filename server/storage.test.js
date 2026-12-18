require('./test-env');
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const { S3Client, CreateBucketCommand, HeadBucketCommand } = require('@aws-sdk/client-s3');

const JWT_SECRET = process.env.JWT_SECRET;

function startMockS3Server() {
  const store = new Map();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const key = url.pathname;

    if (req.method === 'PUT') {
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        store.set(key, {
          body: Buffer.concat(chunks),
          contentType: req.headers['content-type'] || 'application/octet-stream'
        });
        res.writeHead(200, { 'ETag': '"mock-etag-12345"' });
        res.end();
      });
    } else if (req.method === 'GET') {
      const item = store.get(key);
      if (!item) {
        res.writeHead(404, { 'Content-Type': 'application/xml' });
        res.end('<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>');
      } else {
        res.writeHead(200, {
          'Content-Type': item.contentType,
          'Content-Length': String(item.body.length)
        });
        res.end(item.body);
      }
    } else if (req.method === 'DELETE') {
      store.delete(key);
      res.writeHead(204);
      res.end();
    } else {
      res.writeHead(400);
      res.end();
    }
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        server,
        endpoint: `http://127.0.0.1:${port}`,
        store
      });
    });
  });
}

test('1. Local Disk Fallback Mode: upload, retrieve, and delete', async () => {
  // Ensure S3 env vars are unset for local fallback test
  delete process.env.S3_BUCKET_NAME;
  delete process.env.S3_ACCESS_KEY_ID;
  delete process.env.S3_SECRET_ACCESS_KEY;
  delete process.env.S3_ENDPOINT;

  delete require.cache[require.resolve('./services/storageService')];
  const storageService = require('./services/storageService');

  const filename = `test-local-${Date.now()}.png`;
  const testBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03]);

  // Upload
  const uploadRes = await storageService.uploadFile({
    buffer: testBuffer,
    filename,
    mimetype: 'image/png'
  });
  assert.equal(uploadRes.driver, 'local');

  // Retrieve
  const getRes = await storageService.getFile({ filename });
  assert.equal(getRes.contentType, 'image/png');

  const chunks = [];
  for await (const chunk of getRes.stream) {
    chunks.push(chunk);
  }
  assert.deepEqual(Buffer.concat(chunks), testBuffer);

  // Delete
  await storageService.deleteFile({ filename });
  await assert.rejects(async () => storageService.getFile({ filename }));
});

test('2. Real MinIO / S3 Mode: upload, retrieve, delete, and presigned URL', async () => {
  let mockServerObj = null;
  let minioEndpoint = process.env.S3_ENDPOINT || 'http://127.0.0.1:9000';

  // Check if a real MinIO server is reachable
  let isMinioAvailable = false;
  try {
    const checkRes = await fetch(`${minioEndpoint}/minio/health/live`, { signal: AbortSignal.timeout(1000) });
    if (checkRes.ok || checkRes.status === 200 || checkRes.status === 403) {
      isMinioAvailable = true;
    }
  } catch (_e) {}

  if (!isMinioAvailable && !process.env.S3_ENDPOINT) {
    // Spin up embedded S3 server for offline unit runs when MinIO isn't active
    mockServerObj = await startMockS3Server();
    minioEndpoint = mockServerObj.endpoint;
  }

  const bucketName = process.env.S3_BUCKET_NAME || 'vansales-minio-test-bucket';

  process.env.S3_BUCKET_NAME = bucketName;
  process.env.S3_REGION = 'us-east-1';
  process.env.S3_ACCESS_KEY_ID = process.env.S3_ACCESS_KEY_ID || 'minioadmin';
  process.env.S3_SECRET_ACCESS_KEY = process.env.S3_SECRET_ACCESS_KEY || 'minioadminpassword';
  process.env.S3_ENDPOINT = minioEndpoint;
  process.env.S3_FORCE_PATH_STYLE = 'true';

  try {
    delete require.cache[require.resolve('./services/storageService')];
    const storageService = require('./services/storageService');

    assert.equal(storageService.isS3Configured(), true, 'S3 must be configured when env vars are present');

    if (isMinioAvailable) {
      const setupClient = new S3Client({
        region: 'us-east-1',
        credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY },
        endpoint: minioEndpoint,
        forcePathStyle: true
      });
      try {
        await setupClient.send(new HeadBucketCommand({ Bucket: bucketName }));
      } catch (_e) {
        await setupClient.send(new CreateBucketCommand({ Bucket: bucketName })).catch(() => {});
      }
    }

    const filename = `s3-test-${Date.now()}.jpg`;
    const testBuffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

    // A. Upload to S3
    const uploadRes = await storageService.uploadFile({
      buffer: testBuffer,
      filename,
      mimetype: 'image/jpeg'
    });
    assert.equal(uploadRes.driver, 's3');
    assert.equal(uploadRes.bucket, bucketName);

    // B. Retrieve from S3
    const getRes = await storageService.getFile({ filename });
    assert.equal(getRes.driver, 's3');
    assert.equal(getRes.contentType, 'image/jpeg');

    const chunks = [];
    for await (const chunk of getRes.stream) {
      chunks.push(chunk);
    }
    assert.deepEqual(Buffer.concat(chunks), testBuffer, 'Retrieved S3 buffer must match uploaded file');

    // C. Presigned URL generation
    const signedUrl = await storageService.getSignedDownloadUrl({ filename, expiresIn: 60 });
    assert.ok(signedUrl.includes(bucketName), 'Presigned URL must contain bucket name');

    // D. Delete from S3
    await storageService.deleteFile({ filename });
    await assert.rejects(
      async () => storageService.getFile({ filename }),
      'Getting a deleted S3 object must fail'
    );
  } finally {
    if (mockServerObj) {
      mockServerObj.server.close();
    }
  }
});

test('3. S3 Failure Behavior: fails loudly with HTTP 502 Bad Gateway and NO local disk fallback', async () => {
  // Point S3_ENDPOINT at an unreachable port (no listener)
  process.env.S3_BUCKET_NAME = 'vansales-test-bucket';
  process.env.S3_REGION = 'us-east-1';
  process.env.S3_ACCESS_KEY_ID = 'test-access-key';
  process.env.S3_SECRET_ACCESS_KEY = 'test-secret-key';
  process.env.S3_ENDPOINT = 'http://127.0.0.1:59999'; // Unreachable port
  process.env.S3_FORCE_PATH_STYLE = 'true';

  delete require.cache[require.resolve('./services/storageService')];
  delete require.cache[require.resolve('./middleware/upload')];
  delete require.cache[require.resolve('./index')];

  const storageService = require('./services/storageService');
  const uploadMiddleware = require('./middleware/upload');

  const filename = `s3-fail-${Date.now()}.png`;
  const testBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const localFilePath = path.join(storageService.uploadDir, filename);

  // A. Assert uploadFile throws error
  await assert.rejects(
    async () => storageService.uploadFile({ buffer: testBuffer, filename, mimetype: 'image/png' }),
    (err) => {
      assert.ok(err, 'Must throw error when S3 is unreachable');
      return true;
    }
  );

  // B. Assert NO local file created
  assert.equal(fs.existsSync(localFilePath), false, 'Unreachable S3 must NOT silently create local disk file');

  // C. Assert HTTP route returns 502 Bad Gateway
  const req = {
    file: {
      buffer: testBuffer,
      originalname: 'test.png',
      mimetype: 'image/png'
    }
  };

  let statusCode = null;
  let jsonBody = null;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(body) {
      jsonBody = body;
      return this;
    }
  };

  await uploadMiddleware.validateFileSignature(req, res, () => {});

  assert.equal(statusCode, 502, 'S3 storage failure must return HTTP 502 Bad Gateway');
  assert.equal(jsonBody?.error, 'File storage is temporarily unavailable, please try again');
});

test('4. HTTP Endpoint File Serving: authenticated stream retrieval', async (t) => {
  delete process.env.S3_BUCKET_NAME;
  delete process.env.S3_ACCESS_KEY_ID;
  delete process.env.S3_SECRET_ACCESS_KEY;
  delete process.env.S3_ENDPOINT;

  delete require.cache[require.resolve('./services/storageService')];
  delete require.cache[require.resolve('./index')];
  const storageService = require('./services/storageService');
  const app = require('./index');

  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;

  const filename = `test-http-file-${Date.now()}.jpg`;
  const testBuffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

  await storageService.uploadFile({
    buffer: testBuffer,
    filename,
    mimetype: 'image/jpeg'
  });

  t.after(async () => {
    server.close();
    await storageService.deleteFile({ filename }).catch(() => {});
  });

  // Unauthenticated request -> 401 Unauthorized
  const resUnauth = await fetch(`${baseUrl}/api/files/${filename}`);
  assert.equal(resUnauth.status, 401, 'Unauthenticated file request must return 401');

  // Authenticated request -> 200 OK & streams image/jpeg
  // Takeover: authenticateToken now checks that the account exists and is active, so the token must belong to a real user.
  const db = require('./database');
  const user = await db.prisma.user.create({ data: { email: `storage-test-${Date.now()}@example.com`, password: 'x', name: 'Storage test', role: 'ADMIN' } });
  t.after(() => db.prisma.user.delete({ where: { id: user.id } }).catch(() => {}));
  const token = jwt.sign({ userId: user.id, role: 'ADMIN' }, JWT_SECRET, { expiresIn: '15m' });
  const resAuth = await fetch(`${baseUrl}/api/files/${filename}`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  assert.equal(resAuth.status, 200, 'Authenticated file request must return 200 OK');
  assert.equal(resAuth.headers.get('content-type'), 'image/jpeg');

  const arrayBuf = await resAuth.arrayBuffer();
  const resBuffer = Buffer.from(arrayBuf);
  assert.deepEqual(resBuffer, testBuffer, 'HTTP streamed file buffer must match uploaded content');
});
