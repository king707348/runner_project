const assert = require('node:assert/strict')
const { test } = require('node:test')
const { toPublicUser, toAdminUserRow } = require('../../src/mappers/user.mapper')

test('toPublicUser：轉成前端 User 格式且不含敏感欄位', () => {
    const result = toPublicUser({
        id: '7',
        nickname: '阿明',
        email: 'a@pacer.com',
        role: 'USER',
        authProvider: 'GOOGLE',
        hasOauth: true,
        oauthEmail: 'a@gmail.com',
        needsReauth: false,
        mustChangePassword: false,
        passwordHash: '$2b$10$secret',
        encryptedRefreshToken: 'secret',
        createdAt: new Date('2026-11-18T00:00:00Z'),
    })

    assert.deepEqual(result, {
        id: 7,
        nickname: '阿明',
        email: 'a@pacer.com',
        role: 'USER',
        authProvider: 'GOOGLE',
        google: { linked: true, email: 'a@gmail.com', needsReauth: false },
        mustChangePassword: false,
        createdAt: '2026-11-18T00:00:00.000Z',
    })
})

test('toAdminUserRow：只輸出 7 個欄位且不含敏感欄位，isSelf 以數值比較', () => {
    const user = {
        id: '7', nickname: '阿明', email: 'a@pacer.com', role: 'USER', authProvider: 'GOOGLE',
        passwordHash: '$2b$10$secret', encryptedRefreshToken: 'secret', tokenVersion: 3,
        createdAt: new Date('2026-11-18T00:00:00Z'),
    }

    assert.deepEqual(toAdminUserRow(user, 7), {
        id: 7,
        nickname: '阿明',
        email: 'a@pacer.com',
        role: 'USER',
        authProvider: 'GOOGLE',
        createdAt: '2026-11-18T00:00:00.000Z',
        isSelf: true,
    })
    assert.equal(toAdminUserRow(user, '8').isSelf, false)
})
