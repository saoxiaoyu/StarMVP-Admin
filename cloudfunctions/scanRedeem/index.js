const { verifyAdmin } = require('./auth');
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const E = require('./error-codes');

exports.main = async (event, context) => {
  const verified = await verifyAdmin(db, event.adminToken);
  if (verified.error) return verified.error;
  const { adminToken, studentId, reduceStars, reason } = event;

  if (!adminToken) return { code: E.AUTH_MISSING, msg: 'Missing admin token' };

  if (!studentId || typeof studentId !== 'string') {
    return { code: E.ERR_PARAM, msg: '学号不能为空' };
  }
  if (!/^\d{6,12}$/.test(studentId)) {
    return { code: E.ERR_PARAM, msg: '学号格式不正确（应为6-12位数字）' };
  }
  if (typeof reduceStars !== 'number' || !Number.isInteger(reduceStars) || reduceStars < 1 || reduceStars > 99999) {
    return { code: E.ERR_PARAM, msg: '扣除星辰数无效（应为 1-99999 的正整数）' };
  }

  const sessionRes = { data: [verified.admin] };

  if (sessionRes.data.length === 0) {
    return { code: E.AUTH_EXPIRED, msg: 'Invalid or expired token' };
  }

  const admin = sessionRes.data[0];

  try {
    const userRes = await db.collection('users').where({ studentId }).get();
    if (userRes.data.length === 0) {
      return { code: E.BIZ_NOT_FOUND, msg: '找不到该学号用户' };
    }
    const user = userRes.data[0];

    if ((user.currentStars || 0) < reduceStars) {
      return { code: E.ERR_UNKNOWN, msg: `用户星辰不足 (当前: ${user.currentStars || 0})` };
    }

    let transRes = await db.runTransaction(async transaction => {
      const uInfo = await transaction.collection('users').doc(user._id).get();
      if (uInfo.data.currentStars < reduceStars) {
        throw new Error('Not enough stars');
      }

      const newCurrentStars = uInfo.data.currentStars - reduceStars;
      await transaction.collection('users').doc(user._id).update({
        data: { currentStars: newCurrentStars }
      });

      await transaction.collection('points_history').add({
        data: {
          _openid: uInfo.data._openid,
          studentId: studentId,
          amount: -reduceStars,
          reason: reason || '周边核销 / 线下扣除星辰',
          createdAt: new Date()
        }
      });

      return true;
    });

    await db.collection('operation_logs').add({
      data: {
        admin: admin.email,
        type: 'scanRedeem',
        payload: { studentId, reduceStars, reason },
        timestamp: new Date()
      }
    });

    return { code: E.OK, msg: '核销成功' };
  } catch (err) {
    console.error(err);
    if (err.message === 'Not enough stars') {
      return { code: E.ERR_UNKNOWN, msg: '星辰不足以扣除' }
    }
    return { code: E.ERR_UNKNOWN, msg: 'DB Error' };
  }
};
