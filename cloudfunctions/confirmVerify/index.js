const cloud = require('wx-server-sdk');
const { login } = require('./account-login');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
exports.main = async event => {
  const ctx = cloud.getWXContext();
  const openid = ctx.FROM_OPENID || ctx.OPENID;
  if (!openid) return { code: -401, msg: '获取微信身份失败，请重试' };
  try { return await login(db, event, openid); }
  catch (err) { console.error(err); return { code: -1, msg: err.message || '登录失败，请重试' }; }
};
