const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')
const AppError = require('../utils/app-error')
const logger = require('../utils/logger')
const { encryptToken } = require('../utils/token-crypto')
const { REQUIRED_FITNESS_SCOPES } = require('./health/googleFit.client')
const { clearHealthCache } = require('./health/health.service')
const { userRepository } = require('../repositories')
const { toPublicUser } = require('../mappers/user.mapper')

const GOOGLE_DOMAINS = ['gmail.com', 'googlemail.com']
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo'

/**
 * 將明文密碼雜湊（bcrypt，成本 10）。
 * @param {string} password 明文密碼
 * @returns {Promise<string>} bcrypt 雜湊值
 */
function hashPassword(password) {
    return bcrypt.hash(password, 10)
}

/**
 * 比對明文密碼與雜湊值；雜湊值為空（例如 Google 會員）時回傳 false。
 * @param {string} password 明文密碼
 * @param {string | null | undefined} passwordHash 資料庫中的雜湊值
 * @returns {Promise<boolean>}
 */
function comparePassword(password, passwordHash) {
    return bcrypt.compare(password, passwordHash || '')
}

/**
 * 簽發 access token。
 * @param {{ id: number|string, email?: string, role?: string, tokenVersion: number }} user
 * @returns {string} JWT 字串
 */
function signAccessToken(user) {
    return jwt.sign({
        id: user.id,
        email: user.email,
        role: user.role,
        tokenVersion: user.tokenVersion,
    }, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    })
}

function isGoogleEmail(email) {
    const emailDomain = email.split('@')[1]
    return GOOGLE_DOMAINS.includes(emailDomain)
}

function createLoginResult(user) {
    return {
        message: 'Login successful',
        token: signAccessToken(user),
        user: toPublicUser(user),
    }
}

async function exchangeGoogleCode(code, redirectUri, { authFailureStatus = 401 } = {}) {
    const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = process.env
    if (!clientId || !clientSecret) {
        throw new AppError('Google 登入尚未設定', 503, 'GOOGLE_AUTH_NOT_CONFIGURED')
    }

    const tokenBody = new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
    })

    let tokenResponse
    try {
        tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: tokenBody,
            signal: AbortSignal.timeout(5000),
        })
    } catch {
        throw new AppError('無法連線至 Google，請稍後再試', 502, 'GOOGLE_AUTH_UNAVAILABLE')
    }

    let tokenData
    try {
        tokenData = await tokenResponse.json()
    } catch {
        throw new AppError('Google 授權回應無效', 502, 'GOOGLE_AUTH_INVALID_RESPONSE')
    }
    if (!tokenResponse.ok || !tokenData || typeof tokenData !== 'object' || !tokenData.access_token) {
        logger.warn({
            googleError: typeof tokenData?.error === 'string' ? tokenData.error : 'unknown',
        }, 'Google token 交換失敗')
        throw new AppError('Google 授權碼無效或已過期', authFailureStatus, 'GOOGLE_AUTH_FAILED')
    }

    let profileResponse
    try {
        profileResponse = await fetch(GOOGLE_USERINFO_URL, {
            headers: { Authorization: `Bearer ${tokenData.access_token}` },
            signal: AbortSignal.timeout(5000),
        })
    } catch {
        throw new AppError('無法連線至 Google，請稍後再試', 502, 'GOOGLE_AUTH_UNAVAILABLE')
    }

    let profile
    try {
        profile = await profileResponse.json()
    } catch {
        throw new AppError('Google 使用者資料回應無效', 502, 'GOOGLE_AUTH_INVALID_RESPONSE')
    }
    if (!profileResponse.ok) {
        throw new AppError('Google 使用者資料回應無效', 502, 'GOOGLE_AUTH_INVALID_RESPONSE')
    }
    if (!profile || typeof profile !== 'object'
        || typeof profile.sub !== 'string'
        || typeof profile.email !== 'string'
        || profile.email_verified !== true) {
        throw new AppError('Google 帳號未提供已驗證的 Email', authFailureStatus, 'GOOGLE_EMAIL_NOT_VERIFIED')
    }

    const email = profile.email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new AppError('Google 帳號 Email 格式不正確', authFailureStatus, 'GOOGLE_PROFILE_INVALID')
    }

    const fallbackNickname = email.split('@')[0]
    const profileNickname = typeof profile.name === 'string' && profile.name.trim()
        ? profile.name.trim()
        : fallbackNickname
    const refreshToken = typeof tokenData.refresh_token === 'string' && tokenData.refresh_token
        ? tokenData.refresh_token
        : null
    let hasFitnessScope = true
    if (typeof tokenData.scope === 'string') {
        const grantedScopes = new Set(tokenData.scope.split(/\s+/).filter(Boolean))
        const missingScopes = REQUIRED_FITNESS_SCOPES.filter((scope) => !grantedScopes.has(scope))
        if (missingScopes.length > 0) {
            hasFitnessScope = false
            logger.warn({ missingScopes }, 'Google OAuth 未取得完整 Fitness 讀取權限')
        }
    }
    return {
        id: profile.sub,
        email,
        nickname: (profileNickname.length < 2 ? 'Google User' : profileNickname).slice(0, 20),
        refreshToken,
        hasFitnessScope,
    }
}

async function register({ email, nickname, password }) {
    if (isGoogleEmail(email)) {
        throw new AppError('此為 Gmail 帳號，請使用 Google 登入', 400, 'GOOGLE_ACCOUNT')
    }

    const existingUser = await userRepository.findUserByEmail(email)
    if (existingUser) {
        throw new AppError('此 Email 已被註冊', 409, 'EMAIL_EXISTS')
    }

    const passwordHash = await hashPassword(password)

    let user
    try {
        user = await userRepository.createUser({
            email,
            nickname,
            passwordHash,
            role: 'USER',
            hasOauth: false,
            authProvider: 'PASSWORD',
        })
    } catch (error) {
        if (error?.driverError?.code === '23505') {
            throw new AppError('此 Email 已被註冊', 409, 'EMAIL_EXISTS')
        }
        throw error
    }

    logger.info({ userId: user.id }, '使用者註冊成功')
    return user
}

async function login({ email, password }) {
    if (isGoogleEmail(email)) {
        throw new AppError('此為 Gmail 帳號，請使用 Google 登入', 401, 'GOOGLE_ACCOUNT')
    }

    const user = await userRepository.findUserByEmailForLogin(email)
    if (!user) {
        throw new AppError('帳號或密碼錯誤', 401, 'INVALID_CREDENTIALS')
    }
    if (user.authProvider === 'GOOGLE') {
        throw new AppError('此帳號使用 Google 登入，請使用 Google 登入', 401, 'GOOGLE_ACCOUNT')
    }

    const passwordMatches = await comparePassword(password, user.passwordHash)
    if (!passwordMatches) {
        throw new AppError('帳號或密碼錯誤', 401, 'INVALID_CREDENTIALS')
    }

    return createLoginResult(user)
}

async function loginWithGoogle({ code, redirectUri }) {
    const googleProfile = await exchangeGoogleCode(code, redirectUri)
    let user = await userRepository.findUserByOAuth('GOOGLE', googleProfile.id)

    if (!user) {
        const existingEmailUser = await userRepository.findUserByEmail(googleProfile.email)
        if (existingEmailUser) {
            throw new AppError('此 Email 已註冊，請先登入後綁定 Google 帳號', 409, 'GOOGLE_BIND_REQUIRED')
        }

        try {
            user = await userRepository.createUser({
                email: googleProfile.email,
                nickname: googleProfile.nickname,
                passwordHash: null,
                role: 'USER',
                authProvider: 'GOOGLE',
                hasOauth: true,
                oauthProvider: 'GOOGLE',
                oauthId: googleProfile.id,
                oauthEmail: googleProfile.email,
                encryptedRefreshToken: googleProfile.refreshToken ? encryptToken(googleProfile.refreshToken) : null,
                needsReauth: !googleProfile.hasFitnessScope,
            })
        } catch (error) {
            if (error?.driverError?.code !== '23505') {
                throw error
            }
            user = await userRepository.findUserByOAuth('GOOGLE', googleProfile.id)
            if (!user) {
                throw new AppError('此 Email 已註冊，請先登入後綁定 Google 帳號', 409, 'GOOGLE_BIND_REQUIRED')
            }
        }
    } else if (googleProfile.refreshToken) {
        user = await userRepository.updateUser(user.id, {
            encryptedRefreshToken: encryptToken(googleProfile.refreshToken),
            needsReauth: !googleProfile.hasFitnessScope,
        }) || user
        clearHealthCache(user.id)
    } else if (!googleProfile.hasFitnessScope) {
        user = await userRepository.updateUser(user.id, {
            needsReauth: true,
        }) || user
        clearHealthCache(user.id)
    }

    return createLoginResult(user)
}

async function bindGoogleAccount({ userId, code, redirectUri }) {
    const googleProfile = await exchangeGoogleCode(code, redirectUri, { authFailureStatus: 400 })
    const [user, existingOAuthUser] = await Promise.all([
        userRepository.findUserById(userId),
        userRepository.findUserByOAuth('GOOGLE', googleProfile.id),
    ])

    if (!user) {
        throw new AppError('使用者不存在或已被停用', 401, 'UNAUTHORIZED')
    }
    if (existingOAuthUser && String(existingOAuthUser.id) !== String(user.id)) {
        throw new AppError('此 Google 帳號已綁定其他使用者', 409, 'GOOGLE_ACCOUNT_EXISTS')
    }
    if (user.hasOauth && (user.oauthProvider !== 'GOOGLE' || user.oauthId !== googleProfile.id)) {
        throw new AppError('此帳號已綁定其他第三方登入帳號', 409, 'OAUTH_ACCOUNT_EXISTS')
    }

    const updateFields = {
        hasOauth: true,
        oauthProvider: 'GOOGLE',
        oauthId: googleProfile.id,
        oauthEmail: googleProfile.email,
    }
    if (googleProfile.refreshToken) {
        updateFields.encryptedRefreshToken = encryptToken(googleProfile.refreshToken)
        updateFields.needsReauth = !googleProfile.hasFitnessScope
    } else if (!googleProfile.hasFitnessScope) {
        updateFields.needsReauth = true
    } else if (!user.needsReauth) {
        updateFields.needsReauth = false
    }

    let updatedUser
    try {
        updatedUser = await userRepository.updateUser(user.id, updateFields)
    } catch (error) {
        if (error?.driverError?.code === '23505') {
            throw new AppError('此 Google 帳號已綁定其他使用者', 409, 'GOOGLE_ACCOUNT_EXISTS')
        }
        throw error
    }

    clearHealthCache(user.id)
    return toPublicUser(updatedUser)
}

module.exports = { register, login, hashPassword, comparePassword, signAccessToken, loginWithGoogle, bindGoogleAccount }
