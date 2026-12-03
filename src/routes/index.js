/**
 * 需登入的業務路由（/me、/admin），直接掛在根路徑。
 */
const express = require('express');
const meRoutes = require('./me.routes');
const adminRoutes = require('./admin.routes');

const router = express.Router();

router.use('/me', meRoutes);
router.use('/admin', adminRoutes);

module.exports = router;
