const bcrypt = require('bcrypt')
const AppError = require('../utils/app-error')
const logger = require('../utils/logger')
const { userRepository } = require('../repositories')

const GOOGLE_DOMAINS = ['gmail.com', 'googlemail.com']

async function register({ email, nickname, password }) {
    const emailDomain = email.split('@')[1]
    if (GOOGLE_DOMAINS.includes(emailDomain)) {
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

module.exports = { register }
