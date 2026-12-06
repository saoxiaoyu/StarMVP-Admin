const cloud = require('wx-server-sdk');
const { submitQueue } = require('./submit-queue');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
exports.main = async event => {
  const ctx = cloud.getWXContext();
  const openid = ctx.FROM_OPENID || ctx.OPENID;
  if (!openid) return { code: -401, msg: '请先登录' };
  try {
    const users = await db.collection('users').where({ _openid: openid }).limit(2).get();
    if (users.data.length !== 1) return { code: -403, msg: '用户身份不存在或不唯一，请联系管理员' };
    const user = users.data[0];
    if (user.isBanned) return { code: -403, msg: '账户暂不可用' };
    return await submitQueue(db, event, { email: user.email, studentId: user.studentId, userId: user._id, openid });
  } catch (err) { return { code: -1, msg: err.message || '提交失败，请重试' }; }
};
