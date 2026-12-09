/**
 * 前台賽事 API（/events），需登入。
 */
const express = require('express');
const { requireUser } = require('../middlewares/auth.middleware');
const eventController = require('../controllers/event.controller');

const router = express.Router();

router.use(requireUser);

// A11 前台賽事列表
router.get('/', eventController.listEvents);
// A12 前台賽事詳情
router.get('/:id', eventController.getEvent);

module.exports = router;
