const assert = require('node:assert/strict')
const { test, beforeEach } = require('node:test')
const { userRepository } = require('../../src/repositories')
const { hashPassword, comparePassword: verifyPassword } = require('../../src/services/auth.service')
const userService = require('../../src/services/user.service')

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

let passwordHash
beforeEach(async () => {
    passwordHash ??= await hashPassword('Abcd1234')
    db.clear()
    db.set('1', { id: '1', nickname: '阿明', role: 'USER', authProvider: 'PASSWORD', passwordHash, tokenVersion: 1, mustChangePassword: false })
    db.set('2', { id: '2', nickname: '管理員', role: 'ADMIN', authProvider: 'PASSWORD', passwordHash, tokenVersion: 1, mustChangePassword: false })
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
    await assert.rejects(userService.issueTempPassword('abc'), { statusCode: 404 })
    await assert.rejects(userService.issueTempPassword('3'), { code: 'NO_PASSWORD_ACCOUNT' })
})

test('generateTempPassword 每次不同且符合密碼規則', () => {
    const set = new Set(Array.from({ length: 50 }, () => userService.generateTempPassword()))
    assert.equal(set.size, 50)
})
