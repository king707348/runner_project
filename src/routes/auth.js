const express = require('express')
const authController = require('../controllers/auth.controller')
const { authenticate } = require('../middlewares/auth.middleware')

const router = express.Router()

router.post('/register', authController.register)
router.post('/login', authController.login)
router.post('/google', authController.googleLogin)
router.post('/google/bind', authenticate, authController.bindGoogle)
router.post('/logout', authenticate, authController.logout)

module.exports = router
