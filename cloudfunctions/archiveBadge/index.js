const { verifyAdmin } = require('./auth');
const cloud = require('wx-server-sdk');
const { isCustomBadge } = require('./badge-rules');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
exports.main = async event => {
  const verified = await verifyAdmin(db, event.adminToken);
  if (verified.error) return verified.error;
  if (!event.adminToken) return { code: -401, msg: '请先登录' };
  const isArchived = event.isArchived === undefined ? true : event.isArchived;
  if (typeof isArchived !== 'boolean' || typeof event.badgeId !== 'string') return { code: -2, msg: '归档参数无效' };
  try {
    const sessions = { data: [verified.admin] };
    if (!sessions.data.length) return { code: -401, msg: '登录已过期' };
    const admin = sessions.data[0];
    if (admin.role !== 'super') return { code: -403, msg: '仅超级管理员可管理徽章归档' };
    const rows = (await db.collection('warehouse').where({ badgeId: event.badgeId }).limit(2).get()).data;
    if (rows.length !== 1 || !isCustomBadge(rows[0])) return { code: -404, msg: '仅可管理自定义徽章' };
    return await db.runTransaction(async t => {
      const ref = t.collection('warehouse').doc(rows[0]._id);
      const badge = (await ref.get()).data;
      if (!isCustomBadge(badge)) return { code: -404, msg: '徽章不存在' };
      if (!!badge.isArchived !== isArchived) await ref.update({ data: {
        isArchived, updatedAt: new Date(), archivedBy: isArchived ? admin.email : '',
        ...(isArchived ? { archivedAt: new Date() } : { restoredBy: admin.email, restoredAt: new Date() })
      } });
      return { code: 0, msg: isArchived ? '已归档' : '已解除归档', data: { badgeId: badge.badgeId, isArchived } };
    });
  } catch (err) { console.error(err); return { code: -1, msg: err.message || '操作失败，请重试' }; }
};
