const { verifyAdmin } = require('./auth');
const cloud = require('wx-server-sdk');
const crypto = require('crypto');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const E = require('./error-codes');
const hash = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
const normalize = row => String(row && row.studentId || '').trim();

async function optionalDoc(ref) {
  try { return (await ref.get()).data || null; }
  catch (err) {
    if (/not exist|not found|DOCUMENT_NOT_EXIST/i.test(err.message || err.errMsg || '')) return null;
    throw err;
  }
}

async function allWhere(collection, condition) {
  const rows = [];
  let cursor = '';
  while (true) {
    const filter = { ...condition, ...(cursor ? { _id: _.gt(cursor) } : {}) };
    const page = await db.collection(collection).where(filter).orderBy('_id', 'asc').limit(100).get();
    rows.push(...page.data);
    if (page.data.length < 100) return rows;
    cursor = page.data[page.data.length - 1]._id;
  }
}

exports.main = async (event) => {
  const verified = await verifyAdmin(db, event.adminToken);
  if (verified.error) return verified.error;
  if (!event.adminToken) return { code: E.AUTH_MISSING, msg: '请先登录' };
  const session = { data: [verified.admin] };
  if (!session.data.length) return { code: E.AUTH_EXPIRED, msg: '登录已过期' };
  const admin = session.data[0];
  if (admin.role !== 'super') return { code: E.AUTH_FORBIDDEN, msg: '没有审批权限' };
  const approving = ['approve', 'approve_aggregated'].includes(event.action);
  if (!approving && !['reject', 'reject_aggregated'].includes(event.action)) return { code: E.BIZ_BAD_ACTION, msg: '操作类型无效' };
  const rawIds = Array.isArray(event.queueIds) ? event.queueIds : [event.queueId];
  if (!rawIds.length || rawIds.some(id => typeof id !== 'string' || !id)) return { code: E.ERR_PARAM, msg: '缺少审批记录' };
  const ids = [...new Set(rawIds)];
  const owner = crypto.randomBytes(16).toString('hex');
  const claimed = [];
  try {

    for (const id of ids) {
      const queue = await db.runTransaction(async t => {
        const ref = t.collection('approve_queue').doc(id);
        const current = (await ref.get()).data;
        if (!current || current.status !== 'pending') throw new Error('名单已被处理，请刷新列表');
        if (current.processingUntil && new Date(current.processingUntil).getTime() > Date.now()) throw new Error('其他管理员正在处理此名单，请稍后刷新');
        await ref.update({ data: { processingOwner: owner, processingUntil: new Date(Date.now() + 120000) } });
        return current;
      });
      claimed.push({ ...queue, _id: id });
    }
    const activityId = claimed[0].activityId;
    if (claimed.some(q => q.activityId !== activityId)) throw new Error('不能同时审批不同活动的名单');
    if (event.activityId && event.activityId !== activityId) throw new Error('活动与名单不匹配');
    const activity = (await db.collection('activities').doc(activityId).get()).data;
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    if (!activity || !activity.endDate || today <= activity.endDate) throw new Error('活动尚未结束或活动信息不完整');
    const students = new Map();
    if (approving && claimed.some(q => !Array.isArray(q.list) || q.list.some(row => !/^\d{6,12}$/.test(normalize(row))))) {
      throw new Error('名单含无效学号，请核对后再审批');
    }
    claimed.forEach(q => (Array.isArray(q.list) ? q.list : []).forEach(row => {
      const studentId = normalize(row);
      if (/^\d{6,12}$/.test(studentId) && !students.has(studentId)) students.set(studentId, { ...row, studentId, sourceQueueId: q._id });
    }));
    const results = { success: [], skipped: [], failed: [] };
    if (approving) {
      const activityBadgeId = (activity.badge || {}).badgeId || activity.badgeId;
      const badgeIds = ['badge_first_activity', 'badge_active_5', 'badge_active_20', 'badge_active_100', 'badge_stars_1000', 'badge_stars_10000'];
      if (typeof activityBadgeId === 'string' && activityBadgeId.trim()) badgeIds.push(activityBadgeId.trim());
      const warehouseRows = await allWhere('warehouse', { badgeId: _.in(badgeIds) });
      const warehouseMap = new Map(warehouseRows.map(row => [row.badgeId, row._id]));
      const userMap = new Map();
      const studentIds = [...students.keys()];
      for (let i = 0; i < studentIds.length; i += 50) {
        const users = await allWhere('users', { studentId: _.in(studentIds.slice(i, i + 50)) });
        users.forEach(user => userMap.set(user.studentId, userMap.has(user.studentId) ? null : user));
      }

      const rewarded = new Set((await allWhere('checkin_logs', { activityId })).map(log => log.openid));
      const list = [...students.values()];
      for (let i = 0; i < list.length; i += 5) {
        const part = await Promise.all(list.slice(i, i + 5).map(async item => {
          const user = userMap.get(item.studentId);
          if (!user) return { type: 'failed', studentId: item.studentId, reason: '用户不存在或学号不唯一' };
          if (rewarded.has(user._openid)) return { type: 'skipped', studentId: item.studentId, reason: '已获得本活动奖励' };
          try {
            const receiptId = 'activity_' + hash(activityId + ':' + user._openid);
            const issued = await db.runTransaction(async t => {
              const receipt = t.collection('checkin_logs').doc(receiptId);
              if (await optionalDoc(receipt)) return false;
              const queue = (await t.collection('approve_queue').doc(item.sourceQueueId).get()).data;
              if (queue.status !== 'pending' || queue.processingOwner !== owner) throw new Error('审批状态已变化，请刷新重试');
              const ref = t.collection('users').doc(user._id);
              const current = (await ref.get()).data;
              const amount = Number(activity.stars) || 0;
              if (!Number.isFinite(amount) || amount < 0) throw new Error('活动奖励数值无效');
              const total = ((current.stats || {}).totalActivities || 0) + 1;
              const stars = (current.stars || 0) + amount;
              const badges = [...(current.badges || [])];
              const eligible = [[1, 'badge_first_activity'], [5, 'badge_active_5'], [20, 'badge_active_20'], [100, 'badge_active_100']]
                .filter(([count]) => total >= count).map(([, id]) => id);
              if (stars >= 1000) eligible.push('badge_stars_1000');
              if (stars >= 10000) eligible.push('badge_stars_10000');
              if (typeof activityBadgeId === 'string' && activityBadgeId.trim()) eligible.push(activityBadgeId.trim());
              for (const badgeId of eligible) {
                if (badges.some(b => b.badgeId === badgeId)) continue;
                badges.push({ badgeId, earnedAt: new Date() });
                const warehouseId = warehouseMap.get(badgeId);
                if (warehouseId) {
                  const stock = t.collection('warehouse').doc(warehouseId);
                  const latest = (await stock.get()).data;
                  if (latest) await stock.update({ data: { totalIssued: (latest.totalIssued || 0) + 1 } });
                }
              }
              await ref.update({ data: { stars, currentStars: (current.currentStars || 0) + amount,
                'stats.totalActivities': total, badges } });
              if (amount) await t.collection('points_history').doc(receiptId).set({ data: {
                _openid: current._openid, studentId: item.studentId, amount,
                reason: `活动: ${activity.title || activityId}`, createdAt: new Date()
              } });
              await receipt.set({ data: { openid: current._openid, studentId: item.studentId, activityId,
                stars: amount, scanAt: item.scanTime || new Date(), approvedAt: new Date(), approvedBy: admin.email } });
              return true;
            });
            return { type: issued ? 'success' : 'skipped', studentId: item.studentId, reason: issued ? '' : '已获得本活动奖励' };
          } catch (err) { return { type: 'failed', studentId: item.studentId, reason: err.message || '处理失败，可重试' }; }
        }));
        part.forEach(row => row.type === 'success' ? results.success.push(row.studentId) : results[row.type].push(row));
      }
    }
    const failedIds = new Set(results.failed.map(row => row.studentId));
    for (const queue of claimed) {
      await db.runTransaction(async t => {
        const ref = t.collection('approve_queue').doc(queue._id);
        const current = (await ref.get()).data;
        if (current.processingOwner !== owner) throw new Error('审批状态已变化，请刷新核对');
        const hasFailure = (queue.list || []).some(row => failedIds.has(normalize(row)));
        await ref.update({ data: { status: approving ? (hasFailure ? 'pending' : 'approved') : 'rejected',
          processedAt: new Date(), processedBy: admin.email, processingOwner: '', processingUntil: new Date(0) } });
      });
    }
    return { code: E.OK, msg: approving ? '审批完成' : '已驳回', ...(approving ? { results } : {}) };
  } catch (err) {
    console.error(err);
    return { code: E.BIZ_CONFLICT, msg: err.message || '审批未完成，请刷新后重试' };
  } finally {

    for (const queue of claimed) {
      await db.collection('approve_queue').where({ _id: queue._id, processingOwner: owner })
        .update({ data: { processingOwner: '', processingUntil: new Date(0) } }).catch(console.warn);
    }
  }
};
