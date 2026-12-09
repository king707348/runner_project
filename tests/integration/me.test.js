const assert = require('node:assert/strict')
const { test, before, after, beforeEach } = require('node:test')
// 測試不一定有 .env，先給定測試用金鑰
process.env.JWT_SECRET ??= 'test-jwt-secret'

const { AppDataSource } = require('../../db/data-source')
const { userRepository } = require('../../src/repositories')
const { signAccessToken, hashPassword } = require('../../src/services/auth.service')
const app = require('../../src/app')

// 假資料庫：以記憶體 Map 取代 repository，測試「路由 → controller → service」整段串接
// findUserById 故意連 passwordHash 一起回傳，確認回應是靠 toPublicUser 過濾敏感欄位
const db = new Map()
userRepository.findUserById = async (id) => (db.has(String(id)) ? { ...db.get(String(id)) } : null)
userRepository.findUserWithPasswordById = async (id) => (db.has(String(id)) ? { ...db.get(String(id)) } : null)
userRepository.updateUser = async (id, fields) => {
    const current = db.get(String(id))
    // 欄位值為函式代表原生 SQL（例如 'token_version + 1'），這裡以「原值 + 1」模擬
    const applied = Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [key, typeof value === 'function' ? current[key] + 1 : value]),
    )
    const updated = { ...current, ...applied }
    db.set(String(id), updated)
    return { ...updated }
}
userRepository.deleteUser = async (id) => {
    const user = db.get(String(id)) ?? null
    db.delete(String(id))
    return user
}

// A25 / A26：以記憶體資料模擬後台會員列表與降級
const matchKeyword = (user, keyword) => !keyword || user.nickname.includes(keyword) || user.email.includes(keyword)
userRepository.findAdminUsers = async ({ keyword, role, limit, offset }) => {
    const rows = [...db.values()].filter((user) => matchKeyword(user, keyword) && (!role || user.role === role))
    return [rows.slice(offset, offset + limit).map((user) => ({ ...user })), rows.length]
}
userRepository.countUsersByRole = async ({ keyword } = {}) => {
    const counts = { USER: 0, ADMIN: 0 }
    for (const user of db.values()) {
        if (matchKeyword(user, keyword)) counts[user.role] += 1
    }
    return counts
}
userRepository.demoteAdminIfNotLast = async (id) => {
    const admins = [...db.values()].filter((user) => user.role === 'ADMIN')
    if (admins.length <= 1) return 'LAST_ADMIN'
    db.get(String(id)).role = 'USER'
    return 'DEMOTED'
}

/** 讓 middleware 以為資料庫已連線，才會走查資料庫（比對 tokenVersion）的分支 */
function setDbInitialized(value) {
    Object.defineProperty(AppDataSource, 'isInitialized', { value, configurable: true, writable: true })
}

let server
let baseUrl
let passwordHash

before(async () => {
    setDbInitialized(true)
    server = app.listen(0, '127.0.0.1')
    await new Promise((resolve, reject) => {
        server.once('listening', resolve)
        server.once('error', reject)
    })
    baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
    setDbInitialized(false)
    if (server) {
        await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve())
        })
    }
})

beforeEach(async () => {
    passwordHash ??= await hashPassword('Passw0rd1')
    db.clear()
    db.set('1', {
        id: '1', nickname: '阿明', email: 'a@example.com', role: 'USER', authProvider: 'PASSWORD',
        hasOauth: false, passwordHash, tokenVersion: 1, mustChangePassword: false,
        createdAt: new Date('2026-11-26T08:00:00.000Z'),
    })
    db.set('2', {
        id: '2', nickname: '管理員', email: 'admin@example.com', role: 'ADMIN', authProvider: 'PASSWORD',
        hasOauth: false, passwordHash, tokenVersion: 1, mustChangePassword: false,
        createdAt: new Date('2026-11-26T08:00:00.000Z'),
    })
})

/** 以指定會員目前的 tokenVersion 簽發 token */
const tokenOf = (id) => signAccessToken(db.get(id))

/** 帶 Bearer token 呼叫 API */
function call(method, path, token, body) {
    return fetch(`${baseUrl}${path}`, {
        method,
        headers: {
            authorization: `Bearer ${token}`,
            ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    })
}

test('GET /me 回傳完整 User，且不含 passwordHash', async () => {
    const res = await call('GET', '/me', tokenOf('1'))
    const body = await res.json()

    assert.equal(res.status, 200)
    assert.deepEqual(body.data, {
        id: 1,
        nickname: '阿明',
        email: 'a@example.com',
        role: 'USER',
        authProvider: 'PASSWORD',
        google: { linked: false, email: null, needsReauth: false },
        mustChangePassword: false,
        createdAt: '2026-11-26T08:00:00.000Z',
    })
    assert.equal(Object.hasOwn(body.data, 'passwordHash'), false)
})

test('PATCH /me 暱稱不合法回 400，合法回 200 與完整 User', async () => {
    const bad = await call('PATCH', '/me', tokenOf('1'), { nickname: 'x'.repeat(21) })
    assert.equal(bad.status, 400)
    assert.deepEqual(await bad.json(), { success: false, message: '暱稱需為 2～20 字', code: 'VALIDATION_ERROR' })

    const ok = await call('PATCH', '/me', tokenOf('1'), { nickname: '  新暱稱  ' })
    const body = await ok.json()
    assert.equal(ok.status, 200)
    assert.equal(body.data.id, 1)
    assert.equal(body.data.nickname, '新暱稱')
    assert.equal(body.data.email, 'a@example.com')
    assert.equal(Object.hasOwn(body.data, 'passwordHash'), false)
    assert.equal(db.get('1').nickname, '新暱稱')
})

test('PUT /me/password 成功後只在 body 回傳新 token（不帶 Set-Cookie），舊 token 回 401 TOKEN_REVOKED', async () => {
    const oldToken = tokenOf('1')
    const res = await call('PUT', '/me/password', oldToken, { currentPassword: 'Passw0rd1', newPassword: 'Passw0rd2' })
    const body = await res.json()

    assert.equal(res.status, 200)
    // 全專案的 token 一律以 body 回傳、前端放 Authorization 標頭，不另發 cookie
    assert.equal(res.headers.get('set-cookie'), null)
    assert.equal(typeof body.data.token, 'string')
    assert.equal(body.data.mustChangePassword, false)
    assert.equal(db.get('1').tokenVersion, 2)

    const withOld = await call('GET', '/me', oldToken)
    assert.equal(withOld.status, 401)
    assert.equal((await withOld.json()).code, 'TOKEN_REVOKED')

    const withNew = await call('GET', '/me', body.data.token)
    assert.equal(withNew.status, 200)
})

test('POST /auth/logout 回 200 data null，之後舊 token 回 401 TOKEN_REVOKED', async () => {
    const token = tokenOf('1')
    const res = await call('POST', '/auth/logout', token)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { success: true, data: null })
    assert.equal(res.headers.get('set-cookie'), null)
    assert.equal(db.get('1').tokenVersion, 2)

    const withOld = await call('GET', '/me', token)
    assert.equal(withOld.status, 401)
    assert.equal((await withOld.json()).code, 'TOKEN_REVOKED')
})

test('POST /auth/logout 未登入回 401', async () => {
    const res = await fetch(`${baseUrl}/auth/logout`, { method: 'POST' })
    assert.equal(res.status, 401)
})

test('DELETE /me 一般會員回 200，管理員回 403', async () => {
    const user = await call('DELETE', '/me', tokenOf('1'))
    assert.equal(user.status, 200)
    assert.deepEqual(await user.json(), { success: true, data: null })
    assert.equal(db.has('1'), false)

    const admin = await call('DELETE', '/me', tokenOf('2'))
    assert.equal(admin.status, 403)
    assert.equal((await admin.json()).code, 'ADMIN_CANNOT_DELETE_SELF')
    assert.equal(db.has('2'), true)
})

test('POST /admin/users/:id/temp-password 一般會員回 403，管理員回 201', async () => {
    const byUser = await call('POST', '/admin/users/1/temp-password', tokenOf('1'))
    assert.equal(byUser.status, 403)
    assert.equal(db.get('1').tokenVersion, 1)

    const byAdmin = await call('POST', '/admin/users/1/temp-password', tokenOf('2'))
    const body = await byAdmin.json()
    assert.equal(byAdmin.status, 201)
    assert.equal(body.data.userId, 1)
    assert.match(body.data.tempPassword, /^Pcr-[A-Za-z0-9]{4}-[A-Za-z0-9]{3}$/)
    assert.equal(db.get('1').mustChangePassword, true)
    assert.equal(db.get('1').tokenVersion, 2)
})

test('GET /admin/users 一般會員回 403，管理員回列表與 roleCounts', async () => {
    const byUser = await call('GET', '/admin/users', tokenOf('1'))
    assert.equal(byUser.status, 403)

    const byAdmin = await call('GET', '/admin/users?pageSize=8', tokenOf('2'))
    const body = await byAdmin.json()
    assert.equal(byAdmin.status, 200)
    assert.deepEqual(body.meta, {
        page: 1, pageSize: 8, total: 2, totalPages: 1,
        roleCounts: { ALL: 2, USER: 1, ADMIN: 1 },
    })
    assert.equal(body.data.find((row) => row.id === 2).isSelf, true)
    assert.equal(body.data.find((row) => row.id === 1).isSelf, false)
    for (const row of body.data) {
        assert.deepEqual(Object.keys(row).sort(), ['authProvider', 'createdAt', 'email', 'id', 'isSelf', 'nickname', 'role'])
    }
})

test('PATCH /admin/users/:id/role 改自己 403、沒帶 body 400', async () => {
    const self = await call('PATCH', '/admin/users/2/role', tokenOf('2'), { role: 'USER' })
    assert.equal(self.status, 403)
    assert.equal((await self.json()).code, 'CANNOT_MODIFY_SELF')

    const noBody = await call('PATCH', '/admin/users/1/role', tokenOf('2'))
    assert.equal(noBody.status, 400)
    assert.equal((await noBody.json()).code, 'VALIDATION_ERROR')
    assert.equal(db.get('1').role, 'USER')
})

test('PATCH /admin/users/:id/role 升級後回 200，被降級者立即失去權限', async () => {
    const userToken = tokenOf('1')
    const promote = await call('PATCH', '/admin/users/1/role', tokenOf('2'), { role: 'ADMIN' })
    assert.equal(promote.status, 200)
    assert.deepEqual(await promote.json(), { success: true, data: { id: 1, role: 'ADMIN' } })
    assert.equal((await call('GET', '/admin/users', userToken)).status, 200)

    const demote = await call('PATCH', '/admin/users/1/role', tokenOf('2'), { role: 'USER' })
    assert.equal(demote.status, 200)
    // 同一個 token 未失效，但角色每次從 DB 讀取，降級後立即被擋下
    assert.equal((await call('GET', '/admin/users', userToken)).status, 403)
})

test('PATCH /admin/users/:id/role 降級最後一位管理員回 409', async () => {
    db.set('3', { ...db.get('2'), id: '3', nickname: '副管理員', email: 'admin2@example.com' })
    const originalDemote = userRepository.demoteAdminIfNotLast
    // 能呼叫 API 的人本身就是管理員，以替換 repository 模擬「鎖定後只剩 1 位」的情況
    userRepository.demoteAdminIfNotLast = async () => 'LAST_ADMIN'
    try {
        const res = await call('PATCH', '/admin/users/3/role', tokenOf('2'), { role: 'USER' })
        assert.equal(res.status, 409)
        assert.equal((await res.json()).code, 'LAST_ADMIN')
        assert.equal(db.get('3').role, 'ADMIN')
    } finally {
        userRepository.demoteAdminIfNotLast = originalDemote
    }
})
