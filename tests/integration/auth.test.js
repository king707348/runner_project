const assert = require('node:assert/strict')
const { after, before, beforeEach, test } = require('node:test')
const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')
const app = require('../../src/app')
const { userRepository } = require('../../src/repositories/user.repository')

let server
let baseUrl
let existingUser = null
let createdUser
let emailLookupCount
let loginLookupCount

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
    loginLookupCount = 0
    userRepository.findUserByEmail = async () => {
        emailLookupCount += 1
        return existingUser
    }
    userRepository.findUserByEmailForLogin = async () => {
        loginLookupCount += 1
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
        message: 'email、nickname、password 為必填', code: 'VALIDATION_ERROR',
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
        message: 'email、nickname、password 為必填', code: 'VALIDATION_ERROR',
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
        message: '密碼需為 8～72 字，且至少包含一個英文字母與一個數字', code: 'INVALID_PASSWORD',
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
        message: 'Email 格式不正確', code: 'VALIDATION_ERROR',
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
        message: '此 Email 已被註冊', code: 'EMAIL_EXISTS',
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
            message: '此為 Gmail 帳號，請使用 Google 登入', code: 'GOOGLE_ACCOUNT',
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
        message: '此 Email 已被註冊', code: 'EMAIL_EXISTS',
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
            id: 2,
            nickname: 'Runner',
            email: 'runner@example.com',
            role: 'USER',
            authProvider: 'PASSWORD',
            google: { linked: false, email: null, needsReauth: false },
            mustChangePassword: false,
            createdAt: null,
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

test('POST /auth/register rejects a nickname outside 2-20 characters (same rule as PATCH /me)', async () => {
    for (const nickname of ['A', ' A ', 'x'.repeat(21)]) {
        const response = await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'runner@example.com', nickname, password: 'password123' }),
        })

        assert.equal(response.status, 400)
        assert.deepEqual(await response.json(), {
            success: false,
            message: '暱稱需為 2～20 字', code: 'VALIDATION_ERROR',
        })
    }
    assert.equal(createdUser, undefined)
})

// 沒有註冊的使用者 回傳401
test('POST /auth/login returns 401 for non-existent user', async () => {
    const response = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: 'nonexistent@example.com',
            password: 'password123'
        }),
    })

    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), {
        success: false,
        message: '帳號或密碼錯誤', code: 'INVALID_CREDENTIALS',
    })
})

test('POST /auth/login rejects any Gmail address before checking registered users', async () => {
    const response = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@gmail.com', password: 'password123' }),
    })

    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), {
        success: false,
        message: '此為 Gmail 帳號，請使用 Google 登入', code: 'GOOGLE_ACCOUNT',
    })
    assert.equal(loginLookupCount, 0)
})

// 密碼錯誤 回傳401
test('POST /auth/login returns 401 for an incorrect password', async () => {
    existingUser = {
        id: '42',
        email: 'runner@example.com',
        nickname: 'Runner',
        passwordHash: await bcrypt.hash('password123', 10),
    }

    const response = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: 'runner@example.com',
            password: 'wrong-password',
        }),
    })

    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), {
        success: false,
        message: '帳號或密碼錯誤', code: 'INVALID_CREDENTIALS',
    })
})

test('POST /auth/login rejects Google OAuth users with a recognizable error', async () => {
    existingUser = {
        id: '43',
        email: 'google@example.com',
        nickname: 'Google Runner',
        authProvider: 'GOOGLE',
        hasOauth: true,
        passwordHash: null,
    }

    const response = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: 'google@example.com',
            password: 'password123',
        }),
    })

    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), {
        success: false,
        message: '此帳號使用 Google 登入，請使用 Google 登入', code: 'GOOGLE_ACCOUNT',
    })
})

// 登入成功 回傳token
test('POST /auth/login returns a JWT for a valid user', async () => {
    const originalSecret = process.env.JWT_SECRET
    const originalExpiresIn = process.env.JWT_EXPIRES_IN
    const secret = 'test-jwt-secret'
    process.env.JWT_SECRET = secret
    process.env.JWT_EXPIRES_IN = '7d'

    try {
        existingUser = {
            id: '42',
            email: 'runner@example.com',
            nickname: 'Runner',
            role: 'USER',
            authProvider: 'PASSWORD',
            tokenVersion: 1,
            hasOauth: false,
            mustChangePassword: true,
            createdAt: '2026-11-26T08:00:00.000Z',
            passwordHash: await bcrypt.hash('password123', 10),
        }

        const response = await fetch(`${baseUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email: 'runner@example.com',
                password: 'password123',
            }),
        })
        const body = await response.json()

        assert.equal(response.status, 200)
        assert.equal(body.success, true)
        assert.equal(body.data.message, 'Login successful')
        assert.equal(typeof body.data.token, 'string')
        assert.deepEqual(body.data.user, {
            id: 42,
            nickname: 'Runner',
            email: 'runner@example.com',
            role: 'USER',
            authProvider: 'PASSWORD',
            google: { linked: false, email: null, needsReauth: false },
            mustChangePassword: true,
            createdAt: '2026-11-26T08:00:00.000Z',
        })
        assert.equal(Object.hasOwn(body.data.user, 'passwordHash'), false)

        const payload = jwt.verify(body.data.token, secret)
        assert.equal(payload.id, '42')
        assert.equal(payload.email, 'runner@example.com')
        assert.equal(payload.role, 'USER')
        assert.equal(payload.tokenVersion, 1)
        assert.equal(typeof payload.exp, 'number')
    } finally {
        if (originalSecret === undefined) {
            delete process.env.JWT_SECRET
        } else {
            process.env.JWT_SECRET = originalSecret
        }
        if (originalExpiresIn === undefined) {
            delete process.env.JWT_EXPIRES_IN
        } else {
            process.env.JWT_EXPIRES_IN = originalExpiresIn
        }
    }
})