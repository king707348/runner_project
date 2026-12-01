const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')
const AppError = require('../utils/app-error')
const logger = require('../utils/logger')
const { userRepository } = require('../repositories')

const GOOGLE_DOMAINS = ['gmail.com', 'googlemail.com']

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

    const token = signAccessToken(user)

    return {
        message: 'Login successful',
        token,
        user: {
            nickname: user.nickname,
            email: user.email,
            role: user.role,
            hasOauth: user.hasOauth,
            mustChangePassword: user.mustChangePassword,
            createdAt: user.createdAt,
        },
    }
}

module.exports = { register, login, hashPassword, comparePassword, signAccessToken }
