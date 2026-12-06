const { verifyAdmin } = require('./auth');
const cloud = require('wx-server-sdk');
const { submitQueue } = require('./submit-queue');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
exports.main = async event => {
  const verified = await verifyAdmin(db, event.adminToken);
  if (verified.error) return verified.error;
  if (!event.adminToken) return { code: -401, msg: '请先登录' };
  try {
    const sessions = { data: [verified.admin] };
    if (!sessions.data.length) return { code: -401, msg: '登录已过期' };
    return await submitQueue(db, event, { email: sessions.data[0].email, authVersion: verified.admin.authVersion });
  } catch (err) { return { code: -1, msg: err.message || '提交失败，请重试' }; }
};
