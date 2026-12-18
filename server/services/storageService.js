const fs = require('fs');
const path = require('path');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const uploadDir = path.join(__dirname, '../../private_uploads');
fs.mkdirSync(uploadDir, { recursive: true, mode: 0o700 });

// Determine S3 configuration from environment variables
const S3_BUCKET_NAME = process.env.S3_BUCKET_NAME;
const S3_REGION = process.env.S3_REGION || 'us-east-1';
const S3_ENDPOINT = process.env.S3_ENDPOINT; // Optional custom endpoint for MinIO / LocalStack / R2
const S3_ACCESS_KEY_ID = process.env.S3_ACCESS_KEY_ID;
const S3_SECRET_ACCESS_KEY = process.env.S3_SECRET_ACCESS_KEY;
const S3_FORCE_PATH_STYLE = process.env.S3_FORCE_PATH_STYLE === 'true';

let s3Client = null;

function isS3Configured() {
  return Boolean(S3_BUCKET_NAME && S3_ACCESS_KEY_ID && S3_SECRET_ACCESS_KEY);
}

if (isS3Configured()) {
  const clientConfig = {
    region: S3_REGION,
    credentials: {
      accessKeyId: S3_ACCESS_KEY_ID,
      secretAccessKey: S3_SECRET_ACCESS_KEY
    },
    forcePathStyle: S3_FORCE_PATH_STYLE
  };

  if (S3_ENDPOINT) {
    clientConfig.endpoint = S3_ENDPOINT;
  }

  s3Client = new S3Client(clientConfig);
}

const MIME_TYPES_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf'
};

function getMimeType(filename) {
  const ext = path.extname(filename).toLowerCase();
  return MIME_TYPES_BY_EXT[ext] || 'application/octet-stream';
}

/**
  * Upload a file buffer to storage (S3 or Local Disk fallback)
  */
async function uploadFile({ buffer, filename, mimetype, folder = '' }) {
  const key = folder ? `${folder}/${filename}` : filename;
  const contentType = mimetype || getMimeType(filename);

  if (isS3Configured() && s3Client) {
    const command = new PutObjectCommand({
      Bucket: S3_BUCKET_NAME,
      Key: key,
      Body: buffer,
      ContentType: contentType
    });
    await s3Client.send(command);
    return { driver: 's3', key, filename, bucket: S3_BUCKET_NAME };
  } else {
    // Local disk fallback
    const targetDir = folder ? path.join(uploadDir, folder) : uploadDir;
    await fs.promises.mkdir(targetDir, { recursive: true });
    const targetPath = path.join(targetDir, filename);
    await fs.promises.writeFile(targetPath, buffer);
    return { driver: 'local', key, filename, filePath: targetPath };
  }
}

/**
  * Retrieve file stream and metadata from storage (S3 or Local Disk fallback)
  */
async function getFile({ filename, folder = '' }) {
  const key = folder ? `${folder}/${filename}` : filename;

  if (isS3Configured() && s3Client) {
    const command = new GetObjectCommand({
      Bucket: S3_BUCKET_NAME,
      Key: key
    });
    const s3Response = await s3Client.send(command);
    return {
      driver: 's3',
      stream: s3Response.Body,
      contentType: s3Response.ContentType || getMimeType(filename),
      contentLength: s3Response.ContentLength
    };
  } else {
    // Local disk fallback
    const safeFilename = path.basename(filename);
    const targetDir = folder ? path.join(uploadDir, folder) : uploadDir;
    const targetPath = path.join(targetDir, safeFilename);
    await fs.promises.access(targetPath, fs.constants.R_OK);
    const stat = await fs.promises.stat(targetPath);
    const stream = fs.createReadStream(targetPath);
    return {
      driver: 'local',
      stream,
      contentType: getMimeType(safeFilename),
      contentLength: stat.size
    };
  }
}

/**
 * Generate a short-lived presigned URL for direct S3 downloads.
 * Note: Built for direct client-side S3 download acceleration in future phases;
 * active route handlers currently stream files through GET /api/files/:filename to enforce authorization headers.
 */
async function getSignedDownloadUrl({ filename, folder = '', expiresIn = 3600 }) {
  const key = folder ? `${folder}/${filename}` : filename;
  if (!isS3Configured() || !s3Client) {
    throw new Error('S3 Object Storage is not configured.');
  }

  const command = new GetObjectCommand({
    Bucket: S3_BUCKET_NAME,
    Key: key
  });

  return await getSignedUrl(s3Client, command, { expiresIn });
}

/**
  * Delete a file from storage (S3 or Local Disk fallback)
  */
async function deleteFile({ filename, folder = '' }) {
  const key = folder ? `${folder}/${filename}` : filename;

  if (isS3Configured() && s3Client) {
    const command = new DeleteObjectCommand({
      Bucket: S3_BUCKET_NAME,
      Key: key
    });
    await s3Client.send(command);
  } else {
    // Local disk fallback
    const targetDir = folder ? path.join(uploadDir, folder) : uploadDir;
    const targetPath = path.join(targetDir, path.basename(filename));
    await fs.promises.unlink(targetPath).catch(() => {});
  }
}

module.exports = {
  isS3Configured,
  uploadFile,
  getFile,
  getSignedDownloadUrl,
  deleteFile,
  uploadDir
};
