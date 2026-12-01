const crypto = require('crypto');
const { S3Client, PutObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');
const logger = require('../../utils/logger');

const CONTENT_TYPE_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function inferExtension(contentType = '', imageUrl = '') {
  const normalizedType = contentType.split(';')[0].trim().toLowerCase();
  if (CONTENT_TYPE_TO_EXT[normalizedType]) {
    return CONTENT_TYPE_TO_EXT[normalizedType];
  }

  const urlMatch = imageUrl.match(/\.([a-zA-Z0-9]{3,4})(?:[?#]|$)/);
  if (urlMatch) {
    const ext = urlMatch[1].toLowerCase();
    if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) {
      return ext === 'jpeg' ? 'jpg' : ext;
    }
  }

  return 'jpg';
}

function buildS3Key(imageUrl, ext, prefix = 'events') {
  const hash = crypto.createHash('sha256').update(imageUrl).digest('hex').slice(0, 32);
  return `${prefix}/${hash}.${ext}`;
}

class S3StorageService {
  constructor({
    s3Client = null,
    fetchFn = null,
    config = null,
  } = {}) {
    this._customClient = s3Client;
    this._customFetch = fetchFn;
    this._customConfig = config;
    this._cachedClient = null;
  }

  getConfig() {
    if (this._customConfig) {
      return this._customConfig;
    }
    return {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
      region: process.env.AWS_REGION || '',
      bucket: process.env.AWS_S3_BUCKET || '',
    };
  }

  isConfigured() {
    const { accessKeyId, secretAccessKey, region, bucket } = this.getConfig();
    return Boolean(accessKeyId && secretAccessKey && region && bucket);
  }

  getClient() {
    if (this._customClient) {
      return this._customClient;
    }
    if (!this._cachedClient) {
      const { accessKeyId, secretAccessKey, region } = this.getConfig();
      this._cachedClient = new S3Client({
        region,
        credentials: {
          accessKeyId,
          secretAccessKey,
        },
      });
    }
    return this._cachedClient;
  }

  buildPublicUrl(key) {
    const { bucket, region } = this.getConfig();
    return `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
  }

  /**
   * 從外部圖片 URL 下載並上傳至 S3，回傳 S3 公開網址。
   * 若未設定 S3 憑證或上傳失敗，則記錄警告並回傳原始 imageUrl。
   *
   * @param {string} imageUrl 外部圖片網址
   * @param {string} [prefix='events'] S3 目錄前綴
   * @returns {Promise<string>} S3 網址或降級後的原始網址
   */
  async uploadImageFromUrl(imageUrl, prefix = 'events') {
    if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
      return imageUrl;
    }

    if (!this.isConfigured()) {
      logger.warn({ imageUrl }, 'AWS S3 尚未設定完整環境變數，略過圖片上傳並保留原圖網址');
      return imageUrl;
    }

    const fetchFn = this._customFetch || globalThis.fetch;
    const { bucket } = this.getConfig();

    // 預先檢查 S3 是否已有相同 URL 對應的圖片，避免不同環境重複下載與覆蓋上傳
    const guessedExt = inferExtension('', imageUrl);
    const guessedKey = buildS3Key(imageUrl, guessedExt, prefix);
    try {
      await this.getClient().send(new HeadObjectCommand({
        Bucket: bucket,
        Key: guessedKey,
      }));
      const existingUrl = this.buildPublicUrl(guessedKey);
      logger.info({ key: guessedKey, bucket }, 'S3 已有相同賽事圖片，略過重複上傳');
      return existingUrl;
    } catch {
      // 物件不存在（404）或無 HeadObject 權限，繼續執行下載與上傳流程
    }

    try {
      const resp = await fetchFn(imageUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(10000),
      });

      if (!resp.ok) {
        logger.warn({ imageUrl, status: resp.status }, '下載賽事封面圖失敗，保留原圖網址');
        return imageUrl;
      }

      const contentType = resp.headers?.get?.('content-type') || 'image/jpeg';
      const arrayBuffer = await resp.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      if (buffer.length === 0) {
        logger.warn({ imageUrl }, '下載的圖片內容為空，保留原圖網址');
        return imageUrl;
      }

      const ext = inferExtension(contentType, imageUrl);
      const key = buildS3Key(imageUrl, ext, prefix);

      await this.getClient().send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType.split(';')[0].trim() || 'image/jpeg',
      }));

      const publicUrl = this.buildPublicUrl(key);
      logger.info({ key, bucket, size: buffer.length }, '賽事圖片已上傳至 S3');
      return publicUrl;
    } catch (err) {
      logger.warn({ err, imageUrl }, '上傳圖片至 S3 失敗，降級保留原圖網址');
      return imageUrl;
    }
  }
}

module.exports = {
  S3StorageService,
  s3StorageService: new S3StorageService(),
  inferExtension,
  buildS3Key,
};
