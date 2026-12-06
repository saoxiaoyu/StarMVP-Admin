const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const PAGE_SIZE = 20;
const LADDER_FIELDS = {
  nickname: true, avatarUrl: true, stars: true,
  grade: true, studentId: true, _openid: true,
  email: true, customTag: true
};

async function readCache() {
  const result = await db.collection('ladder_cache').doc('latest').get().catch(() => null);
  return result?.data;
}

function orderByRank(query) {
  return query.orderBy('stars', 'desc').orderBy('registeredAt', 'asc');
}

async function readPreview(limit, legacy = false) {
  const cache = await readCache();
  const cached = Array.isArray(cache?.allRank);
  const rows = cached
    ? cache.allRank
    : (await orderByRank(db.collection('users')).limit(limit).field({ stars: true, _id: false }).get()).data;
  const data = rows.slice(0, limit).map((row, index) => {
    const stars = Number.isFinite(row?.stars) ? row.stars : 0;

    if (legacy) return { _id: 'preview-' + (index + 1), nickname: '匿名成员', stars };
    return { stars };
  });
  return cached ? { code: 0, data, cached: true, msg: 'ok' } : { code: 0, data, msg: 'ok' };
}

exports.main = async (event = {}) => {
  const { offset = 0, limit = PAGE_SIZE, type = 'global' } = event;

  try {

    if (type === 'preview') return await readPreview(PAGE_SIZE);

    const wxContext = cloud.getWXContext();
    const openid = wxContext.FROM_OPENID || wxContext.OPENID;
    const member = openid
      ? (await db.collection('users').where({ _openid: openid }).field({ grade: true }).limit(1).get()).data[0]
      : null;
    const gradeRequested = type === 'grade';
    const myGrade = member?.grade;
    if (gradeRequested && !myGrade) {
      return { code: -2, msg: '未找到年级信息', data: [], myGrade: null };
    }
    if (!member) {
      if (offset !== 0 || !Number.isInteger(limit) || limit <= 0) return { code: 0, data: [], msg: 'ok' };
      return await readPreview(Math.min(limit, PAGE_SIZE), true);
    }

    const gradeFields = gradeRequested ? { myGrade } : {};
    const cache = await readCache();
    if (cache) {
      const rows = gradeRequested ? cache.gradeRank?.[myGrade] : cache.allRank;
      return {
        code: 0,
        data: (rows || []).slice(offset, offset + limit),
        ...gradeFields,
        cached: true,
        msg: 'ok'
      };
    }

    const users = db.collection('users');
    const query = gradeRequested ? users.where({ grade: myGrade }) : users;
    const res = await orderByRank(query).skip(offset).limit(limit).field(LADDER_FIELDS).get();
    return { code: 0, data: res.data, ...gradeFields, msg: 'ok' };
  } catch (err) {
    console.error(err);
    return { code: -1, msg: err.message };
  }
};
