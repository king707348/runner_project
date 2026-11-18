const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const { test, beforeEach, afterEach } = require('node:test')
const {
    S3Client, ListObjectsV2Command, HeadObjectCommand, GetObjectCommand, PutObjectCommand, DeleteObjectCommand,
} = require('@aws-sdk/client-s3')
const s3Image = require('../../src/utils/s3-image')

/** 測試前保存的環境變數，結束後還原 */
let originalEnv

/**
 * 建立假的 S3 用戶端：依指令類型回傳預設結果，並記錄收到的指令。
 * @param {Map<Function, object>} responses 指令類別 → 回傳值
 */
function createMockClient(responses) {
    const sentCommands = []
    return {
        sentCommands,
        send: async (command) => {
            sentCommands.push(command)
            return responses.get(command.constructor)
        },
    }
}

beforeEach(() => {
    originalEnv = { ...process.env }
    process.env.AWS_REGION = 'ap-northeast-1'
    process.env.S3_BUCKET = 'test-bucket'
})

afterEach(() => {
    process.env = originalEnv
    s3Image.setS3Client(null)
})

test('s3-image：缺少環境變數時拋出錯誤', () => {
    delete process.env.S3_BUCKET
    assert.throws(() => s3Image.getS3Client(), /S3_BUCKET/)
})

test('s3-image：listObjects 帶入 bucket/prefix 並排除資料夾', async () => {
    const client = createMockClient(new Map([[ListObjectsV2Command, {
        Contents: [{ Key: 'images/', Size: 0 }, { Key: 'images/a.jpg', Size: 123 }],
    }]]))
    s3Image.setS3Client(client)

    const objects = await s3Image.listObjects({ prefix: 'images/' })

    assert.deepEqual(objects, [{ key: 'images/a.jpg', size: 123 }])
    assert.equal(client.sentCommands[0].input.Bucket, 'test-bucket')
    assert.equal(client.sentCommands[0].input.Prefix, 'images/')
})

test('s3-image：getObjectMeta 判斷是否為圖片', async () => {
    s3Image.setS3Client(createMockClient(new Map([[HeadObjectCommand, {
        ContentType: 'image/png', ContentLength: 10,
    }]])))
    assert.equal((await s3Image.getObjectMeta('a.png')).isImage, true)

    s3Image.setS3Client(createMockClient(new Map([[HeadObjectCommand, { ContentType: 'text/plain' }]])))
    assert.equal((await s3Image.getObjectMeta('a.txt')).isImage, false)
})

test('s3-image：downloadObject 將串流寫入本機檔案', async () => {
    s3Image.setS3Client(createMockClient(new Map([[GetObjectCommand, {
        Body: Readable.from([Buffer.from('fake-image')]),
    }]])))
    const destDir = fs.mkdtempSync(path.join(os.tmpdir(), 's3-image-test-'))

    try {
        const filePath = await s3Image.downloadObject('images/a.jpg', destDir)
        assert.equal(filePath, path.join(destDir, 'a.jpg'))
        assert.equal(fs.readFileSync(filePath, 'utf8'), 'fake-image')
    } finally {
        fs.rmSync(destDir, { recursive: true, force: true })
    }
})

test('s3-image：createPresignedUrl 產生含簽章與有效期的網址', async () => {
    s3Image.setS3Client(new S3Client({
        region: 'ap-northeast-1',
        credentials: { accessKeyId: 'AKIDTEST', secretAccessKey: 'secret' },
    }))

    const url = new URL(await s3Image.createPresignedUrl('images/a.jpg', 60))

    assert.match(url.hostname, /^test-bucket\.s3\.ap-northeast-1\.amazonaws\.com$/)
    assert.equal(url.pathname, '/images/a.jpg')
    assert.equal(url.searchParams.get('X-Amz-Expires'), '60')
    assert.ok(url.searchParams.get('X-Amz-Signature'))
})

test('s3-image：uploadImage 依副檔名帶入 Content-Type 與長度', async () => {
    const client = createMockClient(new Map([[PutObjectCommand, { ETag: '"abc"' }]]))
    s3Image.setS3Client(client)

    const result = await s3Image.uploadImage('races/001.PNG', Buffer.from('fake'))

    assert.deepEqual(result, { key: 'races/001.PNG', contentType: 'image/png', etag: '"abc"' })
    const { input } = client.sentCommands[0]
    assert.equal(input.Bucket, 'test-bucket')
    assert.equal(input.ContentType, 'image/png')
    assert.equal(input.ContentLength, 4)
})

test('s3-image：uploadImage 讀取本機檔案並帶入檔案大小', async () => {
    const client = createMockClient(new Map([[PutObjectCommand, {}]]))
    s3Image.setS3Client(client)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's3-image-test-'))
    const filePath = path.join(dir, 'a.jpg')
    fs.writeFileSync(filePath, 'hello-image')

    try {
        await s3Image.uploadImage('a.jpg', filePath)
        const { input } = client.sentCommands[0]
        assert.equal(input.ContentType, 'image/jpeg')
        assert.equal(input.ContentLength, 11)
        // 讀完串流再刪暫存檔，避免串流延遲開檔時檔案已被刪除
        assert.equal(Buffer.concat(await input.Body.toArray()).toString(), 'hello-image')
    } finally {
        fs.rmSync(dir, { recursive: true, force: true })
    }
})

test('s3-image：uploadImage 拒絕非圖片格式且不送出請求', async () => {
    const client = createMockClient(new Map())
    s3Image.setS3Client(client)
    await assert.rejects(s3Image.uploadImage('a.exe', Buffer.from('x')), /不支援的圖片格式/)
    assert.equal(client.sentCommands.length, 0)
})

test('s3-image：deleteObject 送出正確的 bucket 與 key', async () => {
    const client = createMockClient(new Map([[DeleteObjectCommand, {}]]))
    s3Image.setS3Client(client)
    await s3Image.deleteObject('races/001.png')
    assert.ok(client.sentCommands[0] instanceof DeleteObjectCommand)
    assert.deepEqual(client.sentCommands[0].input, { Bucket: 'test-bucket', Key: 'races/001.png' })
})
