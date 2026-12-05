const assert = require('node:assert/strict')
const { test, beforeEach, afterEach } = require('node:test')
const jwt = require('jsonwebtoken')
const { AppDataSource } = require('../../db/data-source')
const { userRepository } = require('../../src/repositories')
const { authenticate, requireUser, requireAdmin } = require('../../src/middlewares/auth.middleware')
// 單元測試不會載入 .env，先給定測試用金鑰
process.env.JWT_SECRET ??= 'test-jwt-secret'
const { signAccessToken } = require('../../src/services/auth.service')

// 假資料庫：以 id 查使用者，取代真實的 repository 查詢
const fakeUsers = new Map()
userRepository.findUserById = async (id) => fakeUsers.get(String(id)) ?? null

/** 讓 middleware 以為資料庫已連線，才會走查資料庫的分支 */
function setDbInitialized(value) {
    Object.defineProperty(AppDataSource, 'isInitialized', { value, configurable: true, writable: true })
}

beforeEach(() => {
    fakeUsers.clear()
    fakeUsers.set('1', { id: '1', nickname: '一般會員', role: 'USER', tokenVersion: 1 })
    fakeUsers.set('2', { id: '2', nickname: '管理員', role: 'ADMIN', tokenVersion: 3 })
    setDbInitialized(true)
})

afterEach(() => {
    setDbInitialized(false)
})

/** 建立帶 Authorization 標頭的假 request */
const reqWithToken = (token) => ({ headers: token ? { authorization: `Bearer ${token}` } : {} })

/**
 * 依序執行 middleware 陣列；遇到 next(err) 就停止並回傳該錯誤。
 * @returns {Promise<Error | null>} 全部通過回傳 null
 */
async function run(middlewares, req) {
    for (const mw of [].concat(middlewares)) {
        let error = null
        await mw(req, {}, (err) => { error = err ?? null })
        if (error) return error
    }
    return null
}

test('requireUser：資料庫已連線時，req.user 為完整的 user entity', async () => {
    const req = reqWithToken(signAccessToken({ id: 1, tokenVersion: 1 }))
    assert.equal(await run(requireUser, req), null)
    assert.equal(req.user.id, '1')
    assert.equal(req.user.nickname, '一般會員')
})

test('requireUser 與 authenticate 為同一個 middleware', () => {
    assert.equal(requireUser, authenticate)
})

test('authenticate：沒有 token 或使用者不存在回 401 UNAUTHORIZED', async () => {
    const cases = [reqWithToken(null), reqWithToken(signAccessToken({ id: 99, tokenVersion: 1 }))]
    for (const req of cases) {
        assert.deepEqual(
            await run(authenticate, req).then(({ statusCode, code }) => ({ statusCode, code })),
            { statusCode: 401, code: 'UNAUTHORIZED' },
        )
    }
})

test('authenticate：tokenVersion 不符回 401 TOKEN_REVOKED', async () => {
    // 修改密碼後 tokenVersion 遞增，舊 token 應失效
    const err = await run(authenticate, reqWithToken(signAccessToken({ id: 1, tokenVersion: 0 })))
    assert.equal(err.statusCode, 401)
    assert.equal(err.code, 'TOKEN_REVOKED')
})

test('authenticate：其他金鑰簽發或非 HS256 的 token 回 401 INVALID_TOKEN', async () => {
    const otherSecret = jwt.sign({ id: '1', tokenVersion: 1 }, 'another-secret', { expiresIn: '7d' })
    const hs512 = jwt.sign({ id: '1', tokenVersion: 1 }, process.env.JWT_SECRET, { algorithm: 'HS512' })
    for (const token of [otherSecret, hs512]) {
        const err = await run(authenticate, reqWithToken(token))
        assert.equal(err.statusCode, 401)
        assert.equal(err.code, 'INVALID_TOKEN')
    }
})

test('requireAdmin：單獨使用也會先驗證登入，未登入回 401', async () => {
    const err = await run(requireAdmin, reqWithToken(null))
    assert.equal(err.statusCode, 401)
})

test('requireAdmin：一般會員 403，管理員通過', async () => {
    const userErr = await run(requireAdmin, reqWithToken(signAccessToken({ id: 1, tokenVersion: 1 })))
    assert.equal(userErr.statusCode, 403)
    assert.equal(userErr.code, 'FORBIDDEN')

    const adminReq = reqWithToken(signAccessToken({ id: 2, tokenVersion: 3 }))
    assert.equal(await run(requireAdmin, adminReq), null)
    assert.equal(adminReq.user.role, 'ADMIN')
})

test('requireAdmin：以資料庫最新角色為準，不信任 token 內的 role', async () => {
    // token 宣稱 ADMIN，但資料庫中是 USER
    const err = await run(requireAdmin, reqWithToken(signAccessToken({ id: 1, role: 'ADMIN', tokenVersion: 1 })))
    assert.equal(err.statusCode, 403)
})
