const assert = require('node:assert/strict')
const { test } = require('node:test')
const { hashPassword, verifyPassword, isValidPassword } = require('../../src/utils/password')

test('password：雜湊比對', async () => {
    const hash = await hashPassword('Abcd1234')
    assert.match(hash, /^\$2[aby]\$10\$/)
    assert.equal(await verifyPassword('Abcd1234', hash), true)
    assert.equal(await verifyPassword('wrong', hash), false)
    // Google 會員沒有密碼雜湊，一律比對失敗
    assert.equal(await verifyPassword('Abcd1234', null), false)
})

test('password：強度規則與前端一致（至少 8 碼，含英文與數字）', () => {
    assert.equal(isValidPassword('Abcd1234'), true)
    for (const x of ['short1', 'abcdefgh', '12345678', null]) assert.equal(isValidPassword(x), false)
})
