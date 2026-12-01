const assert = require('node:assert/strict')
const { test } = require('node:test')
const { hashPassword, comparePassword } = require('../../src/services/auth.service')

test('password：雜湊比對', async () => {
    const hash = await hashPassword('Abcd1234')
    assert.match(hash, /^\$2[aby]\$10\$/)
    assert.equal(await comparePassword('Abcd1234', hash), true)
    assert.equal(await comparePassword('wrong', hash), false)
    // Google 會員沒有密碼雜湊，一律比對失敗
    assert.equal(await comparePassword('Abcd1234', null), false)
})
