/**
 * 管理後台 API（/admin），全部需要管理員權限。
 */
const express = require('express');
const { requireAdmin } = require('../middlewares/auth.middleware');
const adminUserController = require('../controllers/admin-user.controller');
const { triggerManualCrawl } = require('../controllers/admin-crawl.controller');
const adminEventController = require('../controllers/admin-event.controller');
const { getOverview } = require('../controllers/admin-overview.controller');
const { createEventCoverUploadUrl } = require('../controllers/admin-upload.controller');

const router = express.Router();

router.use(requireAdmin);

// A16 後台總覽
router.get('/overview', getOverview);

// A17～A22 後台賽事管理
router.get('/events', adminEventController.listEvents);
router.get('/events/:id', adminEventController.getEvent);
router.post('/events', adminEventController.createEvent);
router.put('/events/:id', adminEventController.updateEvent);
router.patch('/events/:id/status', adminEventController.changeEventStatus);
router.delete('/events/:id', adminEventController.deleteEvent);

// A23 封面圖上傳網址
router.post('/uploads/event-cover', createEventCoverUploadUrl);

// POST /admin/crawl-jobs：管理員手動觸發賽事爬蟲
router.post('/crawl-jobs', triggerManualCrawl);

// A25～A27 後台會員管理
router.get('/users', adminUserController.listUsers);
router.patch('/users/:id/role', adminUserController.updateUserRole);
router.post('/users/:id/temp-password', adminUserController.createTempPassword);

module.exports = router;
