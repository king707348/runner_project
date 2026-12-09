/**
 * 業務路由（/me、/events、/admin、/routes），直接掛在根路徑。
 */
const express = require('express');
const meRoutes = require('./me.routes');
const eventRoutes = require('./event.routes');
const adminRoutes = require('./admin.routes');
const routeRoutes = require('./route.routes');

const router = express.Router();

router.use('/me', meRoutes);
router.use('/events', eventRoutes);
router.use('/admin', adminRoutes);
router.use('/routes', routeRoutes);

module.exports = router;
