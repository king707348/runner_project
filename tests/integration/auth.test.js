const assert = require('node:assert/strict')
const { after, before, beforeEach, test } = require('node:test')
const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')
const app = require('../../src/app')
const { userRepository } = require('../../src/repositories/user.repository')

let server
let baseUrl
let existingUser = null
let existingOAuthUser = null
let userById = null
let createdUser
let emailLookupCount
let loginLookupCount

async function withGoogleOAuth(profile, callback, mock = {}) {
    const originalFetch = global.fetch
    const originalClientId = process.env.GOOGLE_CLIENT_ID
    const originalClientSecret = process.env.GOOGLE_CLIENT_SECRET
    const originalJwtSecret = process.env.JWT_SECRET

    if (mock.credentials === false) {
        delete process.env.GOOGLE_CLIENT_ID
        delete process.env.GOOGLE_CLIENT_SECRET
    } else {
        process.env.GOOGLE_CLIENT_ID = 'test-google-client-id'
        process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret'
    }
    process.env.JWT_SECRET = 'test-google-jwt-secret'

    global.fetch = async (input, options) => {
        const url = String(input)

        if (url === 'https://oauth2.googleapis.com/token') {
            assert.equal(options.method, 'POST')
            const form = new URLSearchParams(options.body)
            assert.equal(form.get('client_id'), 'test-google-client-id')
            assert.equal(form.get('client_secret'), 'test-google-client-secret')
            assert.equal(form.get('code'), 'valid-google-code')
            assert.equal(form.get('redirect_uri'), 'https://runner.example.com/auth/callback')

            return new Response(JSON.stringify(mock.tokenBody || { access_token: 'google-access-token' }), {
                status: mock.tokenStatus || 200,
            })
        }
        if (url === 'https://www.googleapis.com/oauth2/v3/userinfo') {
            assert.equal(options.headers.Authorization, 'Bearer google-access-token')
            return new Response(JSON.stringify(mock.profileBody || profile), { status: mock.profileStatus || 200 })
        }
        return originalFetch(input, options)
    }

    try {
        await callback()
    } finally {
        global.fetch = originalFetch

        if (originalClientId === undefined) delete process.env.GOOGLE_CLIENT_ID
        else process.env.GOOGLE_CLIENT_ID = originalClientId
        if (originalClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET
        else process.env.GOOGLE_CLIENT_SECRET = originalClientSecret
        if (originalJwtSecret === undefined) delete process.env.JWT_SECRET
        else process.env.JWT_SECRET = originalJwtSecret
    }
}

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
    existingOAuthUser = null
    userById = null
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
    userRepository.findUserByOAuth = async () => existingOAuthUser
    userRepository.findUserById = async () => userById
    userRepository.createUser = async (data) => {
        createdUser = data
        return { id: '2', ...data }
    }
    userRepository.updateUser = async (id, fields) => ({
        id,
        ...userById,
        ...fields 
    })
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

test('POST /auth/google requires an authorization code and redirect URI', async () => {
    const response = await fetch(`${baseUrl}/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'valid-google-code' }),
    })

    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), {
        success: false,
        message: 'code、redirectUri 為必填',
        code: 'VALIDATION_ERROR',
    })
})

test('POST /auth/google creates a Google user and returns the required user fields and JWT', async () => {
    await withGoogleOAuth({
        sub: 'google-user-123',
        email: 'Runner@Example.com',
        email_verified: true,
        name: 'Google Runner',
    }, async () => {
        const response = await fetch(`${baseUrl}/auth/google`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                code: 'valid-google-code',
                redirectUri: 'https://runner.example.com/auth/callback',
            }),
        })
        const body = await response.json()

        assert.equal(response.status, 200)
        assert.equal(body.success, true)
        assert.deepEqual(body.data.user, {
            id: 2,
            nickname: 'Google Runner',
            email: 'runner@example.com',
            role: 'USER',
            authProvider: 'GOOGLE',
            google: {
                linked: true,
                email: 'runner@example.com',
                needsReauth: false,
            },
            mustChangePassword: false,
            createdAt: null,
        })
        assert.equal(typeof body.data.token, 'string')
        assert.deepEqual(createdUser, {
            email: 'runner@example.com',
            nickname: 'Google Runner',
            passwordHash: null,
            role: 'USER',
            authProvider: 'GOOGLE',
            hasOauth: true,
            oauthProvider: 'GOOGLE',
            oauthId: 'google-user-123',
            oauthEmail: 'runner@example.com',
            encryptedRefreshToken: null,
            tokenExpiresAt: null,
            needsReauth: false,
        })
        assert.equal(jwt.verify(body.data.token, 'test-google-jwt-secret').id, '2')
    })
})

test('POST /auth/google requires existing email accounts to authenticate and bind explicitly', async () => {
    existingUser = { id: '8', email: 'runner@example.com' }

    await withGoogleOAuth({
        sub: 'google-user-123',
        email: 'runner@example.com',
        email_verified: true,
        name: 'Google Runner',
    }, async () => {
        const response = await fetch(`${baseUrl}/auth/google`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                code: 'valid-google-code',
                redirectUri: 'https://runner.example.com/auth/callback',
            }),
        })

        assert.equal(response.status, 409)
        assert.deepEqual(await response.json(), {
            success: false,
            message: '此 Email 已註冊，請先登入後綁定 Google 帳號',
            code: 'GOOGLE_BIND_REQUIRED',
        })
        assert.equal(createdUser, undefined)
    })
})

test('POST /auth/google/bind requires an authenticated user', async () => {
    const response = await fetch(`${baseUrl}/auth/google/bind`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            code: 'valid-google-code',
            redirectUri: 'https://runner.example.com/auth/callback',
        }),
    })

    assert.equal(response.status, 401)
})

test('POST /auth/google/bind links Google to the authenticated account', async () => {
    userById = {
        id: '42',
        email: 'runner@example.com',
        nickname: 'Runner',
        role: 'USER',
        authProvider: 'PASSWORD',
        hasOauth: false,
        tokenVersion: 1,
        mustChangePassword: false,
    }
    const secret = 'test-google-jwt-secret'
    const token = jwt.sign({ id: '42', email: userById.email, role: userById.role }, secret)

    await withGoogleOAuth({
        sub: 'google-user-123',
        email: 'google-account@gmail.com',
        email_verified: true,
        name: 'Google Runner',
    }, async () => {
        const response = await fetch(`${baseUrl}/auth/google/bind`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
                code: 'valid-google-code',
                redirectUri: 'https://runner.example.com/auth/callback',
            }),
        })
        const body = await response.json()

        assert.equal(response.status, 200)
        assert.deepEqual(body.data.user, {
            id: 42,
            nickname: 'Runner',
            email: 'runner@example.com',
            role: 'USER',
            authProvider: 'PASSWORD',
            google: {
                linked: true,
                email: 'google-account@gmail.com',
                needsReauth: false,
            },
            mustChangePassword: false,
            createdAt: null,
        })
    })
})

test('POST /auth/google/bind rejects a Google identity linked to another account', async () => {
    userById = {
        id: '42',
        email: 'runner@example.com',
        nickname: 'Runner',
        role: 'USER',
        hasOauth: false,
    }
    existingOAuthUser = { id: '43' }
    const token = jwt.sign({ id: '42' }, 'test-google-jwt-secret')

    await withGoogleOAuth({
        sub: 'google-user-123',
        email: 'google-account@gmail.com',
        email_verified: true,
        name: 'Google Runner',
    }, async () => {
        const response = await fetch(`${baseUrl}/auth/google/bind`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
                code: 'valid-google-code',
                redirectUri: 'https://runner.example.com/auth/callback',
            }),
        })

        assert.equal(response.status, 409)
        assert.equal((await response.json()).code, 'GOOGLE_ACCOUNT_EXISTS')
    })
})

test('POST /auth/google rejects Google profiles without a verified email', async () => {
    await withGoogleOAuth({
        sub: 'google-user-123',
        email: 'runner@example.com',
        email_verified: false,
        name: 'Google Runner',
    }, async () => {
        const response = await fetch(`${baseUrl}/auth/google`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                code: 'valid-google-code',
                redirectUri: 'https://runner.example.com/auth/callback',
            }),
        })

        assert.equal(response.status, 401)
        assert.equal((await response.json()).code, 'GOOGLE_EMAIL_NOT_VERIFIED')
    })
})

test('POST /auth/google returns 503 when Google credentials are not configured', async () => {
    await withGoogleOAuth({}, async () => {
        const response = await fetch(`${baseUrl}/auth/google`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                code: 'valid-google-code',
                redirectUri: 'https://runner.example.com/auth/callback',
            }),
        })

        assert.equal(response.status, 503)
        assert.deepEqual(await response.json(), {
            success: false,
            message: 'Google 登入尚未設定',
            code: 'GOOGLE_AUTH_NOT_CONFIGURED',
        })
    }, { credentials: false })
})

test('Google token exchange failures use 401 for login and 400 for bind', async () => {
    userById = { id: '42', email: 'runner@example.com', role: 'USER', hasOauth: false }
    const token = jwt.sign({ id: '42' }, 'test-google-jwt-secret')

    await withGoogleOAuth({}, async () => {
        const body = JSON.stringify({
            code: 'valid-google-code',
            redirectUri: 'https://runner.example.com/auth/callback',
        })
        const loginResponse = await fetch(`${baseUrl}/auth/google`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
        })
        const bindResponse = await fetch(`${baseUrl}/auth/google/bind`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body,
        })

        assert.equal(loginResponse.status, 401)
        assert.equal((await loginResponse.json()).code, 'GOOGLE_AUTH_FAILED')
        assert.equal(bindResponse.status, 400)
        assert.equal((await bindResponse.json()).code, 'GOOGLE_AUTH_FAILED')
    }, { tokenStatus: 400, tokenBody: { error: 'invalid_grant' } })
})

test('Google userinfo failures return 502 for login and bind', async () => {
    userById = { id: '42', email: 'runner@example.com', role: 'USER', hasOauth: false }
    const token = jwt.sign({ id: '42' }, 'test-google-jwt-secret')

    await withGoogleOAuth({}, async () => {
        const body = JSON.stringify({
            code: 'valid-google-code',
            redirectUri: 'https://runner.example.com/auth/callback',
        })
        const loginResponse = await fetch(`${baseUrl}/auth/google`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
        })
        const bindResponse = await fetch(`${baseUrl}/auth/google/bind`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body,
        })

        for (const response of [loginResponse, bindResponse]) {
            assert.equal(response.status, 502)
            assert.equal((await response.json()).code, 'GOOGLE_AUTH_INVALID_RESPONSE')
        }
    }, { profileStatus: 503, profileBody: { error: 'temporarily_unavailable' } })
})

test('POST /auth/google/bind returns 400 for an invalid Google profile', async () => {
    userById = { id: '42', email: 'runner@example.com', role: 'USER', hasOauth: false }
    const token = jwt.sign({ id: '42' }, 'test-google-jwt-secret')

    await withGoogleOAuth({
        sub: 'google-user-123',
        email: 'not-an-email',
        email_verified: true,
        name: 'Google Runner',
    }, async () => {
        const response = await fetch(`${baseUrl}/auth/google/bind`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({
                code: 'valid-google-code',
                redirectUri: 'https://runner.example.com/auth/callback',
            }),
        })

        assert.equal(response.status, 400)
        assert.equal((await response.json()).code, 'GOOGLE_PROFILE_INVALID')
    })
})

test('POST /auth/google/bind returns 400 when Google email is not verified', async () => {
    userById = { id: '42', email: 'runner@example.com', role: 'USER', hasOauth: false }
    const token = jwt.sign({ id: '42' }, 'test-google-jwt-secret')

    await withGoogleOAuth({
        sub: 'google-user-123',
        email: 'runner@example.com',
        email_verified: false,
        name: 'Google Runner',
    }, async () => {
        const response = await fetch(`${baseUrl}/auth/google/bind`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({
                code: 'valid-google-code',
                redirectUri: 'https://runner.example.com/auth/callback',
            }),
        })

        assert.equal(response.status, 400)
        assert.equal((await response.json()).code, 'GOOGLE_EMAIL_NOT_VERIFIED')
    })
})

test('POST /auth/google/bind rejects accounts already linked to another OAuth provider', async () => {
    userById = {
        id: '42',
        email: 'runner@example.com',
        nickname: 'Runner',
        role: 'USER',
        hasOauth: true,
        oauthProvider: 'OTHER',
    }
    const token = jwt.sign({ id: '42' }, 'test-google-jwt-secret')

    await withGoogleOAuth({
        sub: 'google-user-123',
        email: 'google-account@gmail.com',
        email_verified: true,
        name: 'Google Runner',
    }, async () => {
        const response = await fetch(`${baseUrl}/auth/google/bind`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({
                code: 'valid-google-code',
                redirectUri: 'https://runner.example.com/auth/callback',
            }),
        })

        assert.equal(response.status, 409)
        assert.equal((await response.json()).code, 'OAUTH_ACCOUNT_EXISTS')
    })
})

test('POST /auth/google retries the lookup after a concurrent duplicate insert', async () => {
    const concurrentlyCreatedUser = {
        id: '2',
        email: 'runner@example.com',
        nickname: 'Google Runner',
        role: 'USER',
        authProvider: 'GOOGLE',
        hasOauth: true,
        oauthProvider: 'GOOGLE',
        oauthId: 'google-user-123',
        oauthEmail: 'runner@example.com',
        tokenVersion: 1,
    }
    let oauthLookupCount = 0
    userRepository.findUserByOAuth = async () => {
        oauthLookupCount += 1
        return oauthLookupCount === 1 ? null : concurrentlyCreatedUser
    }
    userRepository.createUser = async () => {
        const error = new Error('duplicate key')
        error.driverError = { code: '23505' }
        throw error
    }

    await withGoogleOAuth({
        sub: 'google-user-123',
        email: 'runner@example.com',
        email_verified: true,
        name: 'Google Runner',
    }, async () => {
        const response = await fetch(`${baseUrl}/auth/google`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                code: 'valid-google-code',
                redirectUri: 'https://runner.example.com/auth/callback',
            }),
        })

        assert.equal(response.status, 200)
        assert.equal(oauthLookupCount, 2)
        assert.equal((await response.json()).success, true)
    })
})