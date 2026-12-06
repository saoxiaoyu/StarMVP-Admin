const cloud = require('wx-server-sdk');
const { verifyAdmin } = require('./auth');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
exports.main = async event => {
  const auth = await verifyAdmin(db, event.adminToken);
  if (auth.error) return auth.error;
  return { code: 0, data: { email: auth.admin.email, role: auth.admin.role }, msg: 'ok' };
};
