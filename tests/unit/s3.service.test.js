const test = require('node:test');
const assert = require('node:assert/strict');
const { S3StorageService, inferExtension, buildS3Key } = require('../../src/services/storage/s3.service');

test('inferExtension detects extension from content-type or URL fallback', () => {
  assert.equal(inferExtension('image/png; charset=utf-8', 'https://example.com/a'), 'png');
  assert.equal(inferExtension('image/webp', 'https://example.com/a.jpg'), 'webp');
  assert.equal(inferExtension('application/octet-stream', 'https://example.com/pic.jpeg?v=1'), 'jpg');
  assert.equal(inferExtension('', 'https://example.com/no-ext'), 'jpg');
});

test('buildS3Key produces deterministic idempotent keys for the same URL', () => {
  const k1 = buildS3Key('https://example.com/a.jpg', 'jpg', 'events');
  const k2 = buildS3Key('https://example.com/a.jpg', 'jpg', 'events');
  assert.equal(k1, k2);
  assert.match(k1, /^events\/[a-f0-9]{32}\.jpg$/);
});

test('S3StorageService returns original URL when S3 config is incomplete', async () => {
  const service = new S3StorageService({
    config: { accessKeyId: '', secretAccessKey: '', region: '', bucket: '' },
  });

  const url = 'https://running.biji.co/static/default_jpg/competition_470x246.jpg';
  const result = await service.uploadImageFromUrl(url);
  assert.equal(result, url);
});

test('S3StorageService skips download and upload when object already exists in S3', async () => {
  let fetchCalled = false;
  const mockS3Client = {
    async send() {
      // HeadObjectCommand 成功代表物件已存在
      return {};
    },
  };
  const mockFetch = async () => {
    fetchCalled = true;
    throw new Error('should not fetch when already in S3');
  };

  const service = new S3StorageService({
    s3Client: mockS3Client,
    fetchFn: mockFetch,
    config: {
      accessKeyId: 'test-key',
      secretAccessKey: 'test-secret',
      region: 'ap-southeast-2',
      bucket: 'pacer-race-images-2026',
    },
  });

  const result = await service.uploadImageFromUrl('https://example.com/banner.png', 'events');

  assert.equal(fetchCalled, false);
  assert.match(result, /^https:\/\/pacer-race-images-2026\.s3\.ap-southeast-2\.amazonaws\.com\/events\/[a-f0-9]{32}\.png$/);
});

test('S3StorageService uploads image buffer to S3 and returns S3 public URL', async () => {
  const sentCommands = [];
  const mockS3Client = {
    async send(cmd) {
      if (cmd.constructor.name === 'HeadObjectCommand') {
        const notFound = new Error('NotFound');
        notFound.name = 'NotFound';
        throw notFound;
      }
      sentCommands.push(cmd);
      return {};
    },
  };
  const mockFetch = async () => ({
    ok: true,
    headers: new Headers({ 'content-type': 'image/png' }),
    async arrayBuffer() {
      return Uint8Array.from([137, 80, 78, 71]).buffer;
    },
  });

  const service = new S3StorageService({
    s3Client: mockS3Client,
    fetchFn: mockFetch,
    config: {
      accessKeyId: 'test-key',
      secretAccessKey: 'test-secret',
      region: 'ap-southeast-2',
      bucket: 'pacer-race-images-2026',
    },
  });

  const result = await service.uploadImageFromUrl('https://example.com/banner.png', 'events');

  assert.equal(sentCommands.length, 1);
  assert.equal(sentCommands[0].input.Bucket, 'pacer-race-images-2026');
  assert.equal(sentCommands[0].input.ContentType, 'image/png');
  assert.ok(Buffer.isBuffer(sentCommands[0].input.Body));
  assert.match(result, /^https:\/\/pacer-race-images-2026\.s3\.ap-southeast-2\.amazonaws\.com\/events\/[a-f0-9]{32}\.png$/);
});

test('S3StorageService falls back to original URL when S3 send throws', async () => {
  const mockS3Client = {
    async send() {
      throw new Error('S3 network error');
    },
  };
  const mockFetch = async () => ({
    ok: true,
    headers: new Headers({ 'content-type': 'image/jpeg' }),
    async arrayBuffer() {
      return Uint8Array.from([255, 216, 255]).buffer;
    },
  });

  const service = new S3StorageService({
    s3Client: mockS3Client,
    fetchFn: mockFetch,
    config: {
      accessKeyId: 'test-key',
      secretAccessKey: 'test-secret',
      region: 'ap-southeast-2',
      bucket: 'pacer-race-images-2026',
    },
  });

  const original = 'https://example.com/banner.jpg';
  const result = await service.uploadImageFromUrl(original);
  assert.equal(result, original);
});

test('createPresignedUploadUrl 產生 300 秒有效的上傳網址與公開網址（離線簽章）', async () => {
  const service = new S3StorageService({
    config: { accessKeyId: 'AKIATEST', secretAccessKey: 'secret', region: 'ap-northeast-1', bucket: 'pacer-test' },
  });
  const result = await service.createPresignedUploadUrl({
    key: 'covers/2026/12/a.jpg',
    contentType: 'image/jpeg',
    contentLength: 1000,
  });
  assert.match(result.uploadUrl, /^https:\/\/pacer-test\.s3\.ap-northeast-1\.amazonaws\.com\/covers\/2026\/12\/a\.jpg\?/);
  assert.match(result.uploadUrl, /X-Amz-Expires=300/);
  // 不可帶空內容的 checksum 參數，否則瀏覽器 PUT 實際檔案時 S3 會回 400 BadDigest
  assert.doesNotMatch(result.uploadUrl, /x-amz-(sdk-)?checksum/i);
  assert.equal(result.fileUrl, 'https://pacer-test.s3.ap-northeast-1.amazonaws.com/covers/2026/12/a.jpg');
});

test('createPresignedUploadUrl 在 S3 設定不完整時丟出錯誤', async () => {
  const service = new S3StorageService({
    config: { accessKeyId: 'AKIATEST', secretAccessKey: 'secret', region: 'ap-northeast-1', bucket: '' },
  });
  await assert.rejects(
    () => service.createPresignedUploadUrl({ key: 'covers/a.jpg', contentType: 'image/jpeg', contentLength: 1 }),
    /AWS S3 尚未設定完整環境變數/,
  );
});
