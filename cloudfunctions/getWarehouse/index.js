const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
exports.main = async (event = {}) => {
  try {
    const offset = Math.max(0, Math.floor(Number(event.offset) || 0));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(event.limit) || 100)));
    const query = {};
    if (event.source) query.source = event.source;
    if (!event.includeArchived) query.isArchived = db.command.neq(true);
    const rows = (await db.collection('warehouse').where(query).orderBy('createdAt', 'desc').orderBy('_id', 'desc')
      .skip(offset).limit(limit + 1).get()).data;
    return { code: 0, data: rows.slice(0, limit), hasMore: rows.length > limit, msg: 'ok' };
  } catch (err) { console.error(err); return { code: -1, msg: err.message || '仓库加载失败' }; }
};
