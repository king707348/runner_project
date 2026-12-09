const AppError = require('../utils/app-error')
const { success } = require('../utils/response')
const { isNonEmptyString, isValidPassword, isValidNickname, NICKNAME_MIN_LENGTH, NICKNAME_MAX_LENGTH } = require('../utils/validators')
const { toPublicUser } = require('../mappers/user.mapper')
const authService = require('../services/auth.service')
const userService = require('../services/user.service')

async function register(req, res) {
    const { email, nickname, password } = req.body || {}

    if (!isNonEmptyString(email) || !isNonEmptyString(nickname) || !isNonEmptyString(password)) {
        throw new AppError('email、nickname、password 為必填', 400, 'VALIDATION_ERROR')
    }
    if (!isValidPassword(password)) {
        throw new AppError('密碼需為 8～72 字，且至少包含一個英文字母與一個數字', 400, 'INVALID_PASSWORD')
    }

    const normalizedEmail = email.trim().toLowerCase()
    const normalizedNickname = nickname.trim()

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        throw new AppError('Email 格式不正確', 400, 'VALIDATION_ERROR')
    }
    // 與修改暱稱（PATCH /me）共用同一個規則
    if (!isValidNickname(normalizedNickname)) {
        throw new AppError(`暱稱需為 ${NICKNAME_MIN_LENGTH}～${NICKNAME_MAX_LENGTH} 字`, 400, 'VALIDATION_ERROR')
    }

    const user = await authService.register({
        email: normalizedEmail,
        nickname: normalizedNickname,
        password,
    })

    // 與登入、/me 回傳相同的 User 格式（id 為數字）
    return success(res, toPublicUser(user), 201)
}

async function login(req, res) {
    const { email, password } = req.body || {}

    if (!isNonEmptyString(email) || !isNonEmptyString(password)) {
        throw new AppError('email、password 為必填', 400, 'VALIDATION_ERROR')
    }

    const result = await authService.login({
        email: email.trim().toLowerCase(),
        password,
    })

    return success(res, result)
}

async function googleLogin(req, res) {
    const { code, redirectUri } = req.body || {}
    if (!isNonEmptyString(code) || !isNonEmptyString(redirectUri)) {
        throw new AppError('code、redirectUri 為必填', 400, 'VALIDATION_ERROR')
    }

    const result = await authService.loginWithGoogle({
        code: code.trim(),
        redirectUri: redirectUri.trim(),
    })

    return success(res, result)
}

async function bindGoogle(req, res) {
    const { code, redirectUri } = req.body || {}
    if (!isNonEmptyString(code) || !isNonEmptyString(redirectUri)) {
        throw new AppError('code、redirectUri 為必填', 400, 'VALIDATION_ERROR')
    }

    const user = await authService.bindGoogleAccount({
        userId: req.user.id,
        code: code.trim(),
        redirectUri: redirectUri.trim(),
    })

    return success(res, { user })
}

// A04 登出：讓目前的 token 失效，前端另外清除自己存的 token
async function logout(req, res) {
    await userService.logout(req.user)
    return success(res, null)
}

module.exports = { register, login, googleLogin, bindGoogle, logout }
