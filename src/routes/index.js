/**
 * /api/v1 底下的所有業務路由。
 */
const express = require('express');
const meRoutes = require('./me.routes');
const adminRoutes = require('./admin.routes');

const router = express.Router();

router.use('/me', meRoutes);
router.use('/admin', adminRoutes);

module.exports = router;
