/**
 * 管理後台 API（/admin），全部需要管理員權限。
 */
const express = require('express');
const { requireAdmin } = require('../middlewares/auth.middleware');
const adminUserController = require('../controllers/admin-user.controller');
const { triggerManualCrawl } = require('../controllers/admin-crawl.controller');

const router = express.Router();

router.use(requireAdmin);

// POST /admin/crawl-jobs：管理員手動觸發賽事爬蟲
router.post('/crawl-jobs', triggerManualCrawl);
router.post('/users/:id/temp-password', adminUserController.createTempPassword);

module.exports = router;
