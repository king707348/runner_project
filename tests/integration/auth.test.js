const assert = require('node:assert/strict')
const { after, before, beforeEach, test } = require('node:test')
const bcrypt = require('bcrypt')
const app = require('../../src/app')
const { userRepository } = require('../../src/repositories/user.repository')

let server
let baseUrl
let existingUser = null
let createdUser
let emailLookupCount

before(async () => {
    server = app.listen(0, '127.0.0.1')
    await new Promise((resolve, reject) => {
        server.once('listening', resolve)
        server.once('error', reject)
    })
    baseUrl = `http://127.0.0.1:${server.address().port}`
})

beforeEach(() => {
    existingUser = null
    createdUser = undefined
    emailLookupCount = 0
    userRepository.findUserByEmail = async () => {
        emailLookupCount += 1
        return existingUser
    }
    userRepository.createUser = async (data) => {
        createdUser = data
        return { id: '2', ...data }
    }
})

after(async () => {
    if (server) {
        await new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve())
        })
    }
})

test('POST /auth/register returns a validation error when email is missing', async () => {
    const response = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: 'Runner', password: 'password123' }),
    })

    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), {
        success: false,
        message: 'email、nickname、password 為必填',
        code: 'VALIDATION_ERROR',
    })
})

test('POST /auth/register returns a validation error when nickname is missing', async () => {
    const response = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'runner@example.com', password: 'password123' }),
    })

    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), {
        success: false,
        message: 'email、nickname、password 為必填',
        code: 'VALIDATION_ERROR',
    })
})

test('POST /auth/register rejects a password that does not meet the password rules', async () => {
    const response = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: 'runner@example.com',
            nickname: 'Runner',
            password: '1',
        }),
    })

    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), {
        success: false,
        message: '密碼需為 8～72 字，且至少包含一個英文字母與一個數字',
        code: 'INVALID_PASSWORD',
    })
    assert.equal(emailLookupCount, 0)
    assert.equal(createdUser, undefined)
})

test('POST /auth/register rejects an invalid email format', async () => {
    const response = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: 'not-an-email',
            nickname: 'Runner',
            password: 'password123',
        }),
    })

    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), {
        success: false,
        message: 'Email 格式不正確',
        code: 'VALIDATION_ERROR',
    })
})

test('POST /auth/register rejects nicknames longer than 50 characters', async () => {
    const response = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: 'runner@example.com',
            nickname: 'R'.repeat(51),
            password: 'password123',
        }),
    })

    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), {
        success: false,
        message: '暱稱最多 50 字',
        code: 'VALIDATION_ERROR',
    })
})

test('POST /auth/register returns a conflict for an existing email', async () => {
    existingUser = { id: '1', email: 'runner@example.com' }

    const response = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: 'runner@example.com',
            nickname: 'Runner',
            password: 'password123',
        }),
    })

    assert.equal(response.status, 409)
    assert.deepEqual(await response.json(), {
        success: false,
        message: '此 Email 已被註冊',
        code: 'EMAIL_EXISTS',
    })
    assert.equal(createdUser, undefined)
})

test('POST /auth/register rejects Gmail domains before querying for existing accounts', async () => {
    for (const email of [' Runner@GMAIL.com ', 'runner@googlemail.com']) {
        const response = await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, nickname: 'Runner', password: 'password123' }),
        })

        assert.equal(response.status, 400)
        assert.deepEqual(await response.json(), {
            success: false,
            message: '此為 Gmail 帳號，請使用 Google 登入',
            code: 'GOOGLE_ACCOUNT',
        })
    }
    assert.equal(emailLookupCount, 0)
    assert.equal(createdUser, undefined)
})

test('POST /auth/register returns a conflict for a concurrent duplicate email', async () => {
    userRepository.createUser = async () => {
        const error = new Error('duplicate key')
        error.driverError = { code: '23505' }
        throw error
    }

    const response = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: 'runner@example.com',
            nickname: 'Runner',
            password: 'password123',
        }),
    })

    assert.equal(response.status, 409)
    assert.deepEqual(await response.json(), {
        success: false,
        message: '此 Email 已被註冊',
        code: 'EMAIL_EXISTS',
    })
})

test('POST /auth/register hashes the password and returns only public user fields', async () => {
    const response = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: ' Runner@Example.com ',
            nickname: ' Runner ',
            password: 'password123',
        }),
    })

    assert.equal(response.status, 201)
    assert.deepEqual(await response.json(), {
        success: true,
        data: {
            id: '2',
            email: 'runner@example.com',
            nickname: 'Runner',
        },
    })
    assert.equal(createdUser.email, 'runner@example.com')
    assert.equal(createdUser.nickname, 'Runner')
    assert.equal(createdUser.role, 'USER')
    assert.equal(createdUser.hasOauth, false)
    assert.equal(createdUser.authProvider, 'PASSWORD')
    assert.equal(await bcrypt.compare('password123', createdUser.passwordHash), true)
    assert.equal(Object.hasOwn(createdUser, 'password'), false)
})
