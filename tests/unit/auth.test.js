const assert = require('node:assert/strict')
const { test, beforeEach } = require('node:test')
const { userRepository } = require('../../src/repositories')
const { requireUser, requireAdmin, extractBearerToken } = require('../../src/middlewares/auth')
const { signAccessToken } = require('../../src/auth/token')

// 假資料庫：以 id 查使用者，取代真實的 repository 查詢
const fakeUsers = new Map()
userRepository.findUserById = async (id) => fakeUsers.get(String(id)) ?? null

beforeEach(() => {
    fakeUsers.clear()
    fakeUsers.set('1', { id: '1', role: 'USER', tokenVersion: 1 })
    fakeUsers.set('2', { id: '2', role: 'ADMIN', tokenVersion: 3 })
})

/** 建立帶 Authorization 標頭的假 request */
const reqWithToken = (token) => ({ headers: token ? { authorization: `Bearer ${token}` } : {} })

/** 依序執行 middleware 陣列，回傳是否全部呼叫 next() */
async function run(middlewares, req) {
    let passed = 0
    for (const mw of [].concat(middlewares)) {
        await mw(req, {}, () => { passed++ })
    }
    return passed === [].concat(middlewares).length
}

test('extractBearerToken 只接受 Bearer 格式', () => {
    assert.equal(extractBearerToken(reqWithToken('abc')), 'abc')
    assert.equal(extractBearerToken({ headers: { authorization: 'Basic abc' } }), null)
    assert.equal(extractBearerToken({ headers: {} }), null)
})

test('requireUser：有效 token 會把使用者放到 req.user', async () => {
    const req = reqWithToken(signAccessToken({ id: 1, tokenVersion: 1 }))
    assert.equal(await run(requireUser, req), true)
    assert.equal(req.user.id, '1')
})

test('requireUser：沒有 token、使用者不存在、版本號不符都回 401', async () => {
    const cases = [
        reqWithToken(null),
        reqWithToken(signAccessToken({ id: 99, tokenVersion: 1 })),
        // 修改密碼後 tokenVersion 遞增，舊 token 應失效
        reqWithToken(signAccessToken({ id: 1, tokenVersion: 0 })),
    ]
    for (const req of cases) {
        await assert.rejects(run(requireUser, req), { statusCode: 401, code: 'UNAUTHORIZED' })
    }
})

test('requireAdmin：一般會員 403，管理員通過', async () => {
    const userReq = reqWithToken(signAccessToken({ id: 1, tokenVersion: 1 }))
    await assert.rejects(run(requireAdmin, userReq), { statusCode: 403, code: 'FORBIDDEN' })

    const adminReq = reqWithToken(signAccessToken({ id: 2, tokenVersion: 3 }))
    assert.equal(await run(requireAdmin, adminReq), true)
})

test('組員登入簽發的 token（payload 為 id / tokenVersion）可通過 requireUser', async () => {
    const jwt = require('jsonwebtoken')
    const secret = process.env.JWT_SECRET || 'dev-only-insecure-jwt-secret'
    // 模擬 services/auth.service.js 的 jwt.sign 寫法（未指定 algorithm，預設 HS256）
    const token = jwt.sign({ id: '1', email: 'a@example.com', role: 'USER', tokenVersion: 1 }, secret, { expiresIn: '7d' })
    const req = reqWithToken(token)
    assert.equal(await run(requireUser, req), true)
    assert.equal(req.user.id, '1')
})
