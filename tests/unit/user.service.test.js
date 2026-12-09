const assert = require('node:assert/strict')
const { test, beforeEach } = require('node:test')
const { userRepository } = require('../../src/repositories')
const { hashPassword, comparePassword: verifyPassword } = require('../../src/services/auth.service')
const userService = require('../../src/services/user.service')
const logger = require('../../src/utils/logger')

// 假資料庫：以記憶體 Map 取代 repository，讓測試不需連線 PostgreSQL
const db = new Map()
userRepository.findUserWithPasswordById = async (id) => (db.has(String(id)) ? { ...db.get(String(id)) } : null)
userRepository.updateUser = async (id, fields) => {
    const current = db.get(String(id))
    // 欄位值為函式代表原生 SQL（例如 'token_version + 1'），這裡以「原值 + 1」模擬
    const applied = Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [key, typeof value === 'function' ? current[key] + 1 : value]),
    )
    const updated = { ...current, ...applied }
    db.set(String(id), updated)
    return updated
}
userRepository.deleteUser = async (id) => {
    const user = db.get(String(id)) ?? null
    db.delete(String(id))
    return user
}

userRepository.findUserById = async (id) => (db.has(String(id)) ? { ...db.get(String(id)) } : null)

// A25：記錄 service 傳給 repository 的參數，回傳可由各測試指定的結果
let adminUsersCall
let adminUsersResult
let roleCountsCall
let roleCountsResult
userRepository.findAdminUsers = async (filters) => {
    adminUsersCall = filters
    return adminUsersResult
}
userRepository.countUsersByRole = async (filters) => {
    roleCountsCall = filters
    return roleCountsResult
}

// A26：以記憶體模擬「至少保留 1 位管理員」的降級
let demoteCalls
userRepository.demoteAdminIfNotLast = async (id) => {
    demoteCalls.push(String(id))
    const admins = [...db.values()].filter((user) => user.role === 'ADMIN')
    if (admins.length <= 1) return 'LAST_ADMIN'
    db.get(String(id)).role = 'USER'
    return 'DEMOTED'
}

// 記錄 logger.info 的呼叫，確認變更角色有留下操作紀錄
let logCalls
logger.info = (...args) => { logCalls.push(args) }

let passwordHash
beforeEach(async () => {
    passwordHash ??= await hashPassword('Abcd1234')
    db.clear()
    adminUsersCall = undefined
    adminUsersResult = [[], 0]
    roleCountsCall = undefined
    roleCountsResult = { USER: 0, ADMIN: 0 }
    demoteCalls = []
    logCalls = []
    db.set('1', { id: '1', nickname: '阿明', role: 'USER', authProvider: 'PASSWORD', passwordHash, tokenVersion: 1, mustChangePassword: false })
    db.set('2', { id: '2', nickname: '管理員', role: 'ADMIN', authProvider: 'PASSWORD', passwordHash, tokenVersion: 1, mustChangePassword: false })
    db.set('4', { id: '4', nickname: '副管理員', role: 'ADMIN', authProvider: 'PASSWORD', passwordHash, tokenVersion: 1, mustChangePassword: false })
    db.set('3', { id: '3', nickname: 'Google 會員', role: 'USER', authProvider: 'GOOGLE', passwordHash: null, tokenVersion: 1, mustChangePassword: false })
})

test('updateNickname：去除前後空白後儲存，並回傳完整 User', async () => {
    const result = await userService.updateNickname({ id: '1' }, '  新暱稱  ')
    assert.equal(result.id, 1)
    assert.equal(result.nickname, '新暱稱')
    assert.equal(result.role, 'USER')
    assert.equal(Object.hasOwn(result, 'passwordHash'), false)
    assert.equal(db.get('1').nickname, '新暱稱')
})

test('updateNickname：長度不符或非字串回 VALIDATION_ERROR', async () => {
    for (const bad of ['a', ' a ', 'x'.repeat(21), null, 123]) {
        await assert.rejects(userService.updateNickname({ id: '1' }, bad), (err) => {
            assert.equal(err.code, 'VALIDATION_ERROR')
            // 具體原因需直接放在 message，前端才能顯示
            assert.equal(err.message, '暱稱需為 2～20 字')
            return true
        })
    }
})

test('changePassword：成功後更新雜湊、清除強制改密碼並遞增 tokenVersion', async () => {
    db.get('1').mustChangePassword = true
    const updated = await userService.changePassword({ id: '1' }, { currentPassword: 'Abcd1234', newPassword: 'Newpass99' })
    assert.equal(updated.tokenVersion, 2)
    assert.equal(updated.mustChangePassword, false)
    assert.equal(await verifyPassword('Newpass99', db.get('1').passwordHash), true)
})

test('changePassword：各種錯誤情境', async () => {
    const cases = [
        [{ id: '3' }, { currentPassword: 'x', newPassword: 'Newpass99' }, 'NO_PASSWORD_ACCOUNT', 'Google 會員沒有密碼'],
        [{ id: '1' }, { currentPassword: 'wrong', newPassword: 'Newpass99' }, 'WRONG_PASSWORD', '目前密碼不正確'],
        [{ id: '1' }, { currentPassword: 'Abcd1234', newPassword: 'short' }, 'VALIDATION_ERROR', '新密碼至少 8 碼，需包含英文與數字'],
        [{ id: '1' }, { currentPassword: 'Abcd1234', newPassword: 'Abcd1234' }, 'VALIDATION_ERROR', '新密碼不可與目前密碼相同'],
    ]
    for (const [user, body, code, message] of cases) {
        await assert.rejects(userService.changePassword(user, body), (err) => {
            assert.equal(err.code, code)
            assert.equal(err.message, message)
            return true
        })
    }
    // 失敗時不可改到資料
    assert.equal(db.get('1').tokenVersion, 1)
})

test('deleteOwnAccount：一般會員可刪除，管理員回 403', async () => {
    await userService.deleteOwnAccount({ id: '1', role: 'USER' })
    assert.equal(db.has('1'), false)

    await assert.rejects(userService.deleteOwnAccount({ id: '2', role: 'ADMIN' }), { statusCode: 403, code: 'ADMIN_CANNOT_DELETE_SELF' })
    assert.equal(db.has('2'), true)
})

test('issueTempPassword：產生可登入的臨時密碼並強制改密碼', async () => {
    const result = await userService.issueTempPassword('1')
    assert.equal(result.userId, 1)
    assert.match(result.tempPassword, /^Pcr-[A-Za-z0-9]{4}-[A-Za-z0-9]{3}$/)

    const user = db.get('1')
    assert.equal(user.mustChangePassword, true)
    assert.equal(user.tokenVersion, 2)
    assert.equal(await verifyPassword(result.tempPassword, user.passwordHash), true)
    // 原密碼失效
    assert.equal(await verifyPassword('Abcd1234', user.passwordHash), false)
})

test('issueTempPassword：會員不存在、id 非法、Google 會員', async () => {
    await assert.rejects(userService.issueTempPassword('999'), { statusCode: 404 })
    // id 格式錯誤回 400，與後台賽事 API 一致
    await assert.rejects(userService.issueTempPassword('abc'), { statusCode: 400, code: 'VALIDATION_ERROR', message: '會員編號格式錯誤' })
    await assert.rejects(userService.issueTempPassword('3'), { code: 'NO_PASSWORD_ACCOUNT' })
})

test('logout：遞增 tokenVersion，讓已發出的 token 失效', async () => {
    await userService.logout({ id: '1' })
    assert.equal(db.get('1').tokenVersion, 2)
})

test('generateTempPassword 每次不同且符合密碼規則', () => {
    const set = new Set(Array.from({ length: 50 }, () => userService.generateTempPassword()))
    assert.equal(set.size, 50)
})

test('listUsers：role 不合法回 VALIDATION_ERROR', async () => {
    await assert.rejects(userService.listUsers({ id: 2 }, { role: 'admin' }), {
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: '角色值無效',
    })
})

test('listUsers：空字串 role、空白 keyword 視為沒帶', async () => {
    await userService.listUsers({ id: 2 }, { role: '', keyword: '  ' })
    assert.equal(adminUsersCall.role, undefined)
    assert.equal(adminUsersCall.keyword, undefined)
    assert.deepEqual(roleCountsCall, { keyword: undefined })
})

test('listUsers：keyword 去除前後空白，role 照傳', async () => {
    await userService.listUsers({ id: 2 }, { role: 'ADMIN', keyword: ' 阿明 ' })
    assert.equal(adminUsersCall.role, 'ADMIN')
    assert.equal(adminUsersCall.keyword, '阿明')
    assert.deepEqual(roleCountsCall, { keyword: '阿明' })
})

test('listUsers：分頁預設 8、上限 50，並組出 roleCounts', async () => {
    adminUsersResult = [[], 7]
    roleCountsResult = { USER: 5, ADMIN: 2 }
    const result = await userService.listUsers({ id: 2 }, {})
    assert.equal(adminUsersCall.limit, 8)
    assert.equal(adminUsersCall.offset, 0)
    assert.deepEqual(result.pagination, { page: 1, pageSize: 8, total: 7 })
    assert.deepEqual(result.roleCounts, { ALL: 7, USER: 5, ADMIN: 2 })

    await userService.listUsers({ id: 2 }, { page: '3', pageSize: '999' })
    assert.equal(adminUsersCall.limit, 50)
    assert.equal(adminUsersCall.offset, 100)
})

test('listUsers：rows 經 toAdminUserRow 並標示 isSelf', async () => {
    adminUsersResult = [[
        { id: '2', nickname: '管理員', email: 'admin@pacer.com', role: 'ADMIN', authProvider: 'PASSWORD', passwordHash: 'x', createdAt: new Date('2026-11-18T00:00:00Z') },
        { id: '1', nickname: '阿明', email: 'a@pacer.com', role: 'USER', authProvider: 'PASSWORD', passwordHash: 'x', createdAt: new Date('2026-11-18T00:00:00Z') },
    ], 2]
    const { rows } = await userService.listUsers({ id: 2 }, {})
    assert.deepEqual(rows.map((row) => [row.id, row.isSelf]), [[2, true], [1, false]])
    assert.equal(Object.hasOwn(rows[0], 'passwordHash'), false)
})

test('changeUserRole：查不到回 404', async () => {
    await assert.rejects(userService.changeUserRole({ id: 2 }, '999', 'ADMIN'), {
        statusCode: 404,
        code: 'NOT_FOUND',
        message: '找不到此會員',
    })
})

test('changeUserRole：id 格式錯誤回 400 VALIDATION_ERROR（與 /admin/events/:id 一致）', async () => {
    for (const id of ['abc', '0', '-1', '1.5', '']) {
        await assert.rejects(userService.changeUserRole({ id: 2 }, id, 'ADMIN'), {
            statusCode: 400,
            code: 'VALIDATION_ERROR',
            message: '會員編號格式錯誤',
        })
    }
})

test('changeUserRole：role 不合法回 400', async () => {
    for (const role of [undefined, 'admin', '']) {
        await assert.rejects(userService.changeUserRole({ id: 2 }, '1', role), {
            statusCode: 400,
            code: 'VALIDATION_ERROR',
            message: '角色值無效',
        })
    }
})

test('changeUserRole：改自己回 CANNOT_MODIFY_SELF', async () => {
    await assert.rejects(userService.changeUserRole({ id: 2 }, '2', 'USER'), {
        statusCode: 403,
        code: 'CANNOT_MODIFY_SELF',
        message: '不能修改自己的角色',
    })
    assert.equal(db.get('2').role, 'ADMIN')
})

test('changeUserRole：角色沒變時不寫入也不記 log', async () => {
    let updated = false
    const originalUpdate = userRepository.updateUser
    userRepository.updateUser = async (...args) => { updated = true; return originalUpdate(...args) }
    try {
        const result = await userService.changeUserRole({ id: 2 }, '1', 'USER')
        assert.deepEqual(result, { id: 1, role: 'USER' })
        assert.equal(updated, false)
        assert.deepEqual(demoteCalls, [])
        assert.deepEqual(logCalls, [])
    } finally {
        userRepository.updateUser = originalUpdate
    }
})

test('changeUserRole：升級成功並記 log', async () => {
    const result = await userService.changeUserRole({ id: 2 }, '1', 'ADMIN')
    assert.deepEqual(result, { id: 1, role: 'ADMIN' })
    assert.equal(db.get('1').role, 'ADMIN')
    assert.deepEqual(logCalls, [[{ operatorId: 2, targetUserId: 1, from: 'USER', to: 'ADMIN' }, '管理員變更會員角色']])
})

test('changeUserRole：降級成功', async () => {
    const result = await userService.changeUserRole({ id: 2 }, '4', 'USER')
    assert.deepEqual(result, { id: 4, role: 'USER' })
    assert.deepEqual(demoteCalls, ['4'])
    assert.equal(db.get('4').role, 'USER')
    assert.deepEqual(logCalls, [[{ operatorId: 2, targetUserId: 4, from: 'ADMIN', to: 'USER' }, '管理員變更會員角色']])
})

test('changeUserRole：降級最後一位管理員回 LAST_ADMIN', async () => {
    db.delete('4')
    await assert.rejects(userService.changeUserRole({ id: 99 }, '2', 'USER'), {
        statusCode: 409,
        code: 'LAST_ADMIN',
        message: '至少需保留 1 位管理員',
    })
    assert.equal(db.get('2').role, 'ADMIN')
    assert.deepEqual(logCalls, [])
})

test('changeUserRole：目標已被並發降級（NOT_ADMIN）回 200 且不記 log', async () => {
    const originalDemote = userRepository.demoteAdminIfNotLast
    userRepository.demoteAdminIfNotLast = async () => 'NOT_ADMIN'
    try {
        const result = await userService.changeUserRole({ id: 2 }, '4', 'USER')
        assert.deepEqual(result, { id: 4, role: 'USER' })
        assert.deepEqual(logCalls, [])
    } finally {
        userRepository.demoteAdminIfNotLast = originalDemote
    }
})
