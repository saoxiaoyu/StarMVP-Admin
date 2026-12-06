const cloud = require('wx-server-sdk');
const crypto = require('crypto');
const { findAdmin, isActive, versionOf, normalizeEmail } = require('./auth');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  const email = normalizeEmail(event.email);
  const { code } = event;

  if (!email || !code) {
    return { code: -1, msg: '参数不完整' };
  }

  try {

    const verifyRecords = await db.collection('verify_codes').where({
      email,
      code,
      expireAt: _.gt(new Date())
    }).get();

    if (verifyRecords.data.length === 0) {
      return { code: -1, msg: '验证码错误或已过期' };
    }

    const adminRecord = await findAdmin(db, email);
    if (!isActive(adminRecord)) return { code: -1, msg: '该账号未授权或已被撤权' };
    const role = adminRecord.role;

    const token = crypto.randomBytes(32).toString('hex');

    await db.collection('admin_sessions').add({
      data: {
        token,
        adminId: adminRecord._id,
        authVersion: versionOf(adminRecord.authVersion),
        email,
        role,
        createdAt: new Date(),
        expireAt: new Date(Date.now() + 8 * 60 * 60 * 1000)
      }
    });

    await db.collection('verify_codes').doc(verifyRecords.data[0]._id).remove();

    return {
      code: 0,
      data: { token, role, email },
      msg: '登录成功'
    };

  } catch (err) {
    console.error(err);
    return { code: -1, msg: err.message };
  }
};
