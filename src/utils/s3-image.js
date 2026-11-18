const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const {
  S3Client,
  ListObjectsV2Command,
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

/**
 * AWS S3 圖片存取工具。
 *
 * 必要環境變數：AWS_REGION、S3_BUCKET
 * 金鑰：AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY，未設定時 SDK 會依序改用
 * ~/.aws/credentials → IAM Role。
 *
 * @example
 * const { createPresignedUrl, getObjectStream } = require('../utils/s3-image');
 *
 * // 做法一（建議）：回傳網址，前端直接從 S3 載入圖片，不佔用後端頻寬
 * res.json({ imageUrl: await createPresignedUrl(race.imageKey) });
 *
 * // 做法二：由後端轉送圖片內容
 * const { stream, contentType } = await getObjectStream(key);
 * res.type(contentType);
 * stream.pipe(res);
 *
 * // 上傳：本機檔案或 multer memoryStorage 的 req.file.buffer 皆可
 * await uploadImage('races/001.png', '/path/to/local.png');
 * await uploadImage(`races/${raceId}.png`, req.file.buffer);
 *
 * // 刪除
 * await deleteObject('races/001.png');
 */

/** 列出物件時的預設最大筆數 */
const DEFAULT_LIST_MAX_KEYS = 10;

/** Presigned URL 預設有效秒數 */
const DEFAULT_PRESIGNED_EXPIRES_SECONDS = 300;

/** 允許上傳的圖片副檔名 → Content-Type 對照 */
const IMAGE_CONTENT_TYPES = Object.freeze({
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
});

/** 共用的 S3 用戶端（延遲建立，避免模組載入時就要求環境變數） */
let s3Client = null;

/**
 * 讀取並檢查 S3 相關環境變數。
 * @returns {{ region: string, bucket: string }}
 */
function getS3Config() {
  const region = process.env.AWS_REGION;
  const bucket = process.env.S3_BUCKET;
  if (!region || !bucket) {
    throw new Error('缺少環境變數 AWS_REGION 或 S3_BUCKET，請於 .env 設定');
  }
  return { region, bucket };
}

/**
 * 取得共用的 S3 用戶端，第一次呼叫時才建立。
 * @returns {S3Client}
 */
function getS3Client() {
  s3Client ??= new S3Client({ region: getS3Config().region });
  return s3Client;
}

/**
 * 替換共用的 S3 用戶端（單元測試注入 mock 用）；傳入 null 則下次重新建立。
 * @param {S3Client | null} client
 * @returns {void}
 */
function setS3Client(client) {
  s3Client = client;
}

/**
 * 列出 bucket 中指定前綴的物件。
 * @param {object} [options]
 * @param {string} [options.prefix=''] 物件前綴，例如 images/
 * @param {number} [options.maxKeys=10] 最大筆數
 * @returns {Promise<{ key: string, size: number }[]>} 物件清單（已排除資料夾）
 */
async function listObjects({ prefix = '', maxKeys = DEFAULT_LIST_MAX_KEYS } = {}) {
  const { Contents = [] } = await getS3Client().send(
    new ListObjectsV2Command({ Bucket: getS3Config().bucket, Prefix: prefix, MaxKeys: maxKeys }),
  );
  return Contents.filter(({ Key }) => !Key.endsWith('/')).map(({ Key, Size }) => ({
    key: Key,
    size: Size,
  }));
}

/**
 * 讀取物件 metadata。
 * @param {string} key 物件 key
 * @returns {Promise<{ contentType: string | undefined, contentLength: number | undefined, lastModified: Date | undefined, isImage: boolean }>}
 */
async function getObjectMeta(key) {
  const { ContentType, ContentLength, LastModified } = await getS3Client().send(
    new HeadObjectCommand({ Bucket: getS3Config().bucket, Key: key }),
  );
  return {
    contentType: ContentType,
    contentLength: ContentLength,
    lastModified: LastModified,
    isImage: ContentType?.startsWith('image/') ?? false,
  };
}

/**
 * 取得物件內容的 Readable stream，可直接 pipe 給 Express 的 res 回傳圖片。
 * @param {string} key 物件 key
 * @returns {Promise<{ stream: import('node:stream').Readable, contentType: string | undefined, contentLength: number | undefined }>}
 */
async function getObjectStream(key) {
  const { Body, ContentType, ContentLength } = await getS3Client().send(
    new GetObjectCommand({ Bucket: getS3Config().bucket, Key: key }),
  );
  return { stream: Body, contentType: ContentType, contentLength: ContentLength };
}

/**
 * 下載物件到本機資料夾（串流寫檔，避免整個檔案載入記憶體）。
 * @param {string} key 物件 key
 * @param {string} destDir 輸出資料夾，不存在時自動建立
 * @returns {Promise<string>} 本機檔案路徑
 */
async function downloadObject(key, destDir) {
  const { stream } = await getObjectStream(key);
  await fs.promises.mkdir(destDir, { recursive: true });
  const filePath = path.join(destDir, path.basename(key));
  await pipeline(stream, fs.createWriteStream(filePath));
  return filePath;
}

/**
 * 產生可暫時存取私有物件的 Presigned URL（前端可直接放進 <img src>）。
 * @param {string} key 物件 key
 * @param {number} [expiresIn=300] 有效秒數
 * @returns {Promise<string>} Presigned URL
 */
async function createPresignedUrl(key, expiresIn = DEFAULT_PRESIGNED_EXPIRES_SECONDS) {
  return getSignedUrl(
    getS3Client(),
    new GetObjectCommand({ Bucket: getS3Config().bucket, Key: key }),
    { expiresIn },
  );
}

/**
 * 依物件 key 的副檔名取得圖片 Content-Type；非允許的圖片格式則拋出錯誤。
 * @param {string} key 物件 key
 * @returns {string} Content-Type，例如 image/png
 */
function getImageContentType(key) {
  const contentType = IMAGE_CONTENT_TYPES[path.extname(key).toLowerCase()];
  if (!contentType) {
    throw new Error(`不支援的圖片格式：${key}（允許 ${Object.keys(IMAGE_CONTENT_TYPES).join('、')}）`);
  }
  return contentType;
}

/**
 * 將上傳來源轉成 PutObject 需要的 Body 與長度。
 * 本機檔案用串流讀取，避免大檔整個載入記憶體；串流必須帶 ContentLength，S3 才能接受。
 * @param {Buffer | string} source Buffer 或本機檔案路徑
 * @returns {Promise<{ body: Buffer | import('node:fs').ReadStream, contentLength: number }>}
 */
async function toUploadBody(source) {
  if (Buffer.isBuffer(source)) return { body: source, contentLength: source.length };
  const { size } = await fs.promises.stat(source);
  return { body: fs.createReadStream(source), contentLength: size };
}

/**
 * 上傳圖片到 S3（同名 key 會直接覆蓋）。
 * Content-Type 依 key 的副檔名決定，瀏覽器開啟網址時才會直接顯示圖片而非下載。
 * @param {string} key 物件 key，例如 races/001.png
 * @param {Buffer | string} source 圖片 Buffer 或本機檔案路徑
 * @returns {Promise<{ key: string, contentType: string, etag: string | undefined }>}
 */
async function uploadImage(key, source) {
  const contentType = getImageContentType(key);
  const { body, contentLength } = await toUploadBody(source);
  const { ETag } = await getS3Client().send(
    new PutObjectCommand({
      Bucket: getS3Config().bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      ContentLength: contentLength,
    }),
  );
  return { key, contentType, etag: ETag };
}

/**
 * 刪除 S3 物件。
 * 注意：S3 對不存在的 key 也會回傳成功，若需確認存在請先呼叫 getObjectMeta。
 * @param {string} key 物件 key
 * @returns {Promise<void>}
 */
async function deleteObject(key) {
  await getS3Client().send(new DeleteObjectCommand({ Bucket: getS3Config().bucket, Key: key }));
}

module.exports = {
  getS3Client,
  setS3Client,
  listObjects,
  getObjectMeta,
  getObjectStream,
  downloadObject,
  createPresignedUrl,
  uploadImage,
  deleteObject,
};
