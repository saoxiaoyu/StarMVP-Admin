const { verifyAdmin } = require('./auth');
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { getAssignableBadge } = require('./badge-rules');

exports.main = async (event, context) => {
  const verified = await verifyAdmin(db, event.adminToken);
  if (verified.error) return verified.error;
  const { adminToken, title, description, location, startDate, endDate, stars, imgUrl, rewardBadgeId, activityType, activityTypeColor } = event;
  if (!adminToken) return { code: -401, msg: 'Missing admin token' };

  const sessionRes = { data: [verified.admin] };

  if (sessionRes.data.length === 0) {
    return { code: -401, msg: 'Invalid or expired token' };
  }

  if (activityType !== undefined && (typeof activityType !== 'string' || [...activityType.trim()].length > 4)) {
    return { code: -2, msg: '活动分类最多 4 个字' };
  }

  if (!title || typeof title !== 'string' || title.trim().length === 0 || title.length > 50) {
    return { code: -2, msg: '活动标题应为1-50个字符' };
  }
  if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    return { code: -2, msg: '开始日期格式不正确（应为 YYYY-MM-DD）' };
  }
  if (!endDate || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return { code: -2, msg: '结束日期格式不正确（应为 YYYY-MM-DD）' };
  }
  if (stars !== undefined && stars !== null && (typeof stars !== 'number' || stars < 0 || stars > 100)) {
    return { code: -2, msg: '星辰奖励应为0-100' };
  }
  if (description && typeof description === 'string' && description.length > 1000) {
    return { code: -2, msg: '活动描述不能超过1000个字符' };
  }
  if (location && typeof location === 'string' && location.length > 200) {
    return { code: -2, msg: '活动地点不能超过200个字符' };
  }

  try {
    if (rewardBadgeId) await getAssignableBadge(db, rewardBadgeId);
    const res = await db.collection('activities').add({
      data: {
        title,
        description,
        location,
        startDate,
        endDate,
        stars: stars || 0,
        imgUrl: imgUrl || '',
        badgeId: rewardBadgeId || null,
        activityType: (activityType || '').trim() || '活动',
        activityTypeColor: activityTypeColor || '#5B6AF5',
        publishedBy: sessionRes.data[0].email,
        createdAt: new Date()
      }
    });

    return { code: 0, data: res._id };
  } catch (err) {
    console.error(err);
    return { code: -1, msg: err.message || '活动发布失败' };
  }
};
