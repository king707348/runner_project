const assert = require('node:assert/strict')
const { after, before, test } = require('node:test')
require('dotenv').config()
const app = require('../../src/app')

// 整合測試：以隨機埠號啟動真實 HTTP 伺服器，再用 fetch 驗證回應
let server
let baseUrl

before(async () => {
    // 埠號傳 0 由作業系統分配空閒埠，避免與開發中的伺服器衝突
    server = app.listen(0, '127.0.0.1')
    await new Promise((resolve, reject) => {
        server.once('listening', resolve)
        server.once('error', reject)
    })
    baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
    if (server) {
        await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve())
        })
    }
})

test('GET / returns the existing success response', async () => {
    const response = await fetch(baseUrl)

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
        status: 'success',
        statusCode: 200,
        message: 'ok'
    })
})

test('GET /health returns a successful health response', async () => {
    const response = await fetch(`${baseUrl}/health`)

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
        status: 'success',
        statusCode: 200,
        message: 'success get health',
        data: {}
    })
})

test('CORS preflight 回傳明確的來源並允許 credentials', async () => {
    const { parseAllowedOrigins } = require('../../src/config/cors')
    const allowed = parseAllowedOrigins(process.env.CORS_ORIGIN)
    // 用允許清單中的第一個來源（或任意來源）發出預檢請求
    const requestOrigin = allowed === true ? 'https://client.example' : allowed[0]
    const response = await fetch(`${baseUrl}/health`, {
        method: 'OPTIONS',
        headers: {
            Origin: requestOrigin,
            'Access-Control-Request-Method': 'GET'
        }
    })

    assert.equal(response.status, 204)
    // 搭配 credentials 時不可回傳 *，必須是請求的來源
    assert.equal(response.headers.get('access-control-allow-origin'), requestOrigin)
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true')
    assert.match(response.headers.get('access-control-allow-methods'), /GET/)
})

test('GET /api-docs.json exposes the documented API paths', async () => {
    const response = await fetch(`${baseUrl}/api-docs.json`)
    const spec = await response.json()

    assert.equal(response.status, 200)
    assert.equal(spec.openapi, '3.0.3')
    assert.ok(spec.paths['/'])
    assert.ok(spec.paths['/health'])
    assert.deepEqual(spec.paths['/auth/register'].post.requestBody.content['application/json'].schema.required, [
        'email',
        'nickname',
        'password'
    ])
    assert.ok(spec.paths['/auth/register'].post.responses[201])
    // 註冊、登入、/me 回傳同一個 User 格式
    assert.equal(
        spec.paths['/auth/register'].post.responses[201].content['application/json'].schema.properties.data.$ref,
        '#/components/schemas/User'
    )
    assert.equal(
        spec.paths['/auth/login'].post.responses[200].content['application/json'].schema.properties.data.properties.user.$ref,
        '#/components/schemas/User'
    )
    // 錯誤回應需與實際格式一致：{ success: false, message, code? }
    const registerError = spec.paths['/auth/register'].post.responses[400].content['application/json']
    assert.equal(registerError.schema.$ref, '#/components/schemas/ErrorBody')
    assert.equal(registerError.examples.googleAccount.value.code, 'GOOGLE_ACCOUNT')
    const loginError = spec.paths['/auth/login'].post.responses[401].content['application/json']
    assert.equal(loginError.schema.$ref, '#/components/schemas/ErrorBody')
    assert.equal(loginError.examples.googleAccount.value.code, 'GOOGLE_ACCOUNT')
    assert.deepEqual(Object.keys(spec.components.schemas.ErrorBody.properties), ['success', 'message', 'code'])
})

test('GET /api-docs serves the Swagger UI', async () => {
    const response = await fetch(`${baseUrl}/api-docs/`)
    const html = await response.text()

    assert.equal(response.status, 200)
    assert.match(html, /swagger-ui/i)
})

test('未定義的路徑回傳統一格式的 404', async () => {
    const response = await fetch(`${baseUrl}/not-exist`)

    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), {
        success: false,
        message: '找不到路徑 GET /not-exist', code: 'NOT_FOUND'
    })
})

test('JSON 格式錯誤回傳統一格式的 400', async () => {
    const response = await fetch(`${baseUrl}/health`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{bad json'
    })
    const body = await response.json()

    assert.equal(response.status, 400)
    assert.equal(body.success, false)
    assert.equal(body.code, 'BAD_REQUEST')
})

test('未帶 token 呼叫需登入的 API 回傳 401', async () => {
    const response = await fetch(`${baseUrl}/me`)
    const body = await response.json()

    assert.equal(response.status, 401)
    assert.equal(body.code, 'UNAUTHORIZED')
})

test('token 格式錯誤回傳 401', async () => {
    const response = await fetch(`${baseUrl}/me`, {
        headers: { Authorization: 'Bearer not-a-jwt' }
    })

    assert.equal(response.status, 401)
    assert.equal((await response.json()).code, 'INVALID_TOKEN')
})

// 驗證 request id：未帶入時自動產生；有帶入時沿用
test('回應帶有 X-Request-Id，且會沿用請求帶入的 id', async () => {
    const generated = await fetch(`${baseUrl}/`)
    assert.ok(generated.headers.get('x-request-id'))

    const reused = await fetch(`${baseUrl}/`, { headers: { 'X-Request-Id': 'my-id' } })
    assert.equal(reused.headers.get('x-request-id'), 'my-id')
})
