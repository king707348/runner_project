const assert = require('node:assert/strict')
const { test } = require('node:test')
const { toPublicUser } = require('../../src/mappers/user.mapper')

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
