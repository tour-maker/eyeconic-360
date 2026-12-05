// Image storage: Garage on the VPS (S3-compatible). Any S3 service works with the same code.
//   S3_ENDPOINT           https://s3.360eye.tech
//   S3_REGION             garage
//   S3_BUCKET             img.360eye.tech
//   S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY   from setup-image-server.sh (keep secret)
//   IMAGES_PUBLIC_URL     https://img.360eye.tech   (what visitors load)
import { S3Client, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { need } from './client.mjs';

export const CONTENT_TYPES = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.avif': 'image/avif', '.svg': 'image/svg+xml', '.gif': 'image/gif', '.pdf': 'application/pdf' };
export const contentType = (key) => CONTENT_TYPES[(/\.[^./]+$/.exec(key)?.[0] ?? '').toLowerCase()] ?? 'application/octet-stream';

export function storage() {
  const client = new S3Client({
    endpoint: need('S3_ENDPOINT', 'https://s3.360eye.tech'),
    region: process.env.S3_REGION || 'garage',
    forcePathStyle: true, // Garage: path-style addressing
    credentials: { accessKeyId: need('S3_ACCESS_KEY_ID'), secretAccessKey: need('S3_SECRET_ACCESS_KEY') },
  });
  const Bucket = need('S3_BUCKET', 'img.360eye.tech');
  const publicUrl = need('IMAGES_PUBLIC_URL', 'https://img.360eye.tech').replace(/\/+$/, '');
  return {
    bucket: Bucket,
    publicUrl,
    url: (key) => `${publicUrl}/${key.split('/').map(encodeURIComponent).join('/')}`,
    /** size in bytes, or null if the object is not there */
    async size(key) {
      try { return (await client.send(new HeadObjectCommand({ Bucket, Key: key }))).ContentLength ?? null; }
      catch (e) { if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound') return null; throw e; }
    },
    put: (key, body) => client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType(key) })),
  };
}
