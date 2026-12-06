const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  const { offset = 0, limit = 10, activeOnly = false, sortBy } = event;
  try {
    let query = db.collection('activities');

    const baseFilter = { isDeleted: _.neq(true) };

    if (activeOnly) {
      const now = new Date();
      const d = new Date(now.getTime() + 8 * 60 * 60 * 1000);
      const today = d.toISOString().slice(0, 10);
      query = query.where({
        ...baseFilter,
        startDate: _.lte(today),
        endDate: _.gte(today)
      });
    } else {
      query = query.where(baseFilter);
    }

    query = sortBy === 'activityTime'
      ? query.orderBy('startDate', 'desc').orderBy('createdAt', 'desc').orderBy('_id', 'desc')
      : query.orderBy('createdAt', 'desc');
    const res = await query
      .skip(offset)
      .limit(limit + 1)
      .get();

    const hasMore = res.data.length > limit;
    const data = hasMore ? res.data.slice(0, limit) : res.data;

    return { code: 0, data, hasMore, msg: 'ok' };
  } catch (err) {
    console.error(err);
    return { code: -1, msg: err.message };
  }
};
