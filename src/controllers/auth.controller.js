const AppError = require('../utils/app-error')
const { success } = require('../utils/response')
const { isNonEmptyString, isValidPassword } = require('../utils/validators')
const authService = require('../services/auth.service')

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
    if (normalizedNickname.length > 50) {
        throw new AppError('暱稱最多 50 字', 400, 'VALIDATION_ERROR')
    }

    const user = await authService.register({
        email: normalizedEmail,
        nickname: normalizedNickname,
        password,
    })

    return success(res, {
        id: user.id,
        email: user.email,
        nickname: user.nickname,
    }, 201)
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

module.exports = { register, login, googleLogin, bindGoogle }
