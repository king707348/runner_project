/**
 * 管理後台 API（/admin），全部需要管理員權限。
 */
const express = require('express');
const { requireAdmin } = require('../middlewares/auth');
const adminUserController = require('../controllers/admin-user.controller');

const router = express.Router();

router.use(requireAdmin);

router.post('/users/:id/temp-password', adminUserController.createTempPassword);

module.exports = router;
