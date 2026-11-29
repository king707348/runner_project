const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')
const AppError = require('../utils/app-error')
const logger = require('../utils/logger')
const { userRepository } = require('../repositories')

const GOOGLE_DOMAINS = ['gmail.com', 'googlemail.com']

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

    const passwordHash = await bcrypt.hash(password, 10)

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

    const passwordMatches = await bcrypt.compare(password, user.passwordHash || '')
    if (!passwordMatches) {
        throw new AppError('帳號或密碼錯誤', 401, 'INVALID_CREDENTIALS')
    }

    const token = jwt.sign({
        id: user.id,
        email: user.email,
        role: user.role,
        tokenVersion: user.tokenVersion,
    }, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    })

    return {
        message: 'Login successful',
        token,
        user: {
            nickname: user.nickname,
            email: user.email,
            role: user.role,
            has_oauth: user.hasOauth,
            must_change_password: user.mustChangePassword,
            created_at: user.createdAt,
        },
    }
}

module.exports = { register, login }
