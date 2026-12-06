const crypto = require('crypto');
const hash = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);
const { getAssignableBadge, isCustomBadge } = require('./badge-rules');
const { optionalDoc } = require('./auth');
function validate(event) {
  const { batchId, studentIds, awardType, awardValue } = event;
  const reason = typeof event.reason === 'string' ? event.reason.trim() : '';
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(batchId || '')) throw new Error('缺少有效批次编号');
  if (!Array.isArray(studentIds) || !studentIds.length || studentIds.length > 1000 || studentIds.some(id => typeof id !== 'string' || !/^\d{6,12}$/.test(id))) throw new Error('学号格式错误或超过 1000 人');
  if (!reason || reason.length > 200) throw new Error('请填写 200 字以内的发放原由');
  if (!['stars','badges'].includes(awardType) || (awardType === 'stars' && (!Number.isInteger(awardValue) || !awardValue || Math.abs(awardValue) > 10000)) || (awardType === 'badges' && (typeof awardValue !== 'string' || !awardValue.trim()))) throw new Error('奖励参数无效');
  return { studentIds: [...new Set(studentIds)].sort(), awardType, awardValue, reason };
}
const batchDocId = (email, id) => 'reward_batch_' + hash(email + ':' + id);
const fingerprint = payload => hash(JSON.stringify({ ids: payload.studentIds, awardType: payload.awardType, awardValue: payload.awardValue, reason: payload.reason }));
async function issueSlice(db, ids, payload, admin, docId, batchId) {
  let warehouse = null, badgeError = '';
  if (payload.awardType === 'badges') {
    try { warehouse = await getAssignableBadge(db, payload.awardValue); }
    catch (err) { badgeError = err.message || '徽章暂不可发放'; }
  }
  const users = await db.collection('users').where({ studentId: db.command.in(ids) }).limit(100).get();
  const userMap = new Map();
  users.data.forEach(user => userMap.set(user.studentId, userMap.has(user.studentId) ? null : user));
  const items = [];

  const concurrency = payload.awardType === 'badges' ? 1 : 5;
  for (let i = 0; i < ids.length; i += concurrency) {
    items.push(...await Promise.all(ids.slice(i, i + concurrency).map(async studentId => {
      const receiptId = 'reward_item_' + hash(docId + ':' + studentId);
      try {
        return await db.runTransaction(async t => {
          const receipt = t.collection('operation_logs').doc(receiptId);
          const previous = await optionalDoc(receipt);
          if (previous) return previous.result;
          if (badgeError) return { studentId, status: 'failed', reason: badgeError };
          const user = userMap.get(studentId);
          if (!user) return { studentId, status: userMap.has(studentId) ? 'failed' : 'unmatched', reason: userMap.has(studentId) ? '学号对应多个账户，请先核对' : '用户尚未注册' };
          const userRef = t.collection('users').doc(user._id);
          const current = (await userRef.get()).data;
          if (!current || current.studentId !== studentId) throw new Error('用户信息已变化，请重试');
          let status = 'success';
          if (payload.awardType === 'stars') {
            await userRef.update({ data: { stars: (current.stars || 0) + payload.awardValue, currentStars: (current.currentStars || 0) + payload.awardValue } });
            await t.collection('points_history').doc(receiptId).set({ data: { _openid: current._openid, studentId, amount: payload.awardValue, reason: payload.reason, batchId, createdAt: new Date() } });
          } else {
            const badges = current.badges || [];
            if (badges.some(b => b.badgeId === payload.awardValue)) status = 'skipped';
            else {
              const ref = t.collection('warehouse').doc(warehouse._id);
              const latest = (await ref.get()).data;
              if (!isCustomBadge(latest) || latest.isArchived || latest.badgeId !== payload.awardValue) throw new Error('该徽章已不可发放，请刷新列表');
              await ref.update({ data: { totalIssued: (latest.totalIssued || 0) + 1 } });
              await userRef.update({ data: { badges: [...badges, { badgeId: payload.awardValue, earnedAt: new Date() }] } });
            }
          }
          const result = { studentId, status, reason: status === 'skipped' ? '已拥有该徽章' : '' };
          await receipt.set({ data: { admin: admin.email, type: 'batchRewardItem', batchId, batchDocId: docId, result, timestamp: new Date() } });
          return result;
        });
      } catch (err) { return { studentId, status: 'failed', reason: String(err.message || '处理失败').slice(0,160) }; }
    })));
  }
  return items;
}
async function runBatch(db, event, admin) {
  const payload = validate(event), ids = payload.studentIds;
  const cursor = event.cursor === undefined ? 0 : event.cursor;
  if (!Number.isInteger(cursor) || cursor < 0 || cursor >= ids.length) throw new Error('处理进度无效');
  const id = batchDocId(admin.email, event.batchId), signature = fingerprint(payload);
  await db.runTransaction(async t => {
    const ref = t.collection('operation_logs').doc(id), old = await optionalDoc(ref);
    if (old) {
      if (old.version === 2) throw new Error('请使用新版批次协议');
      if (old.fingerprint !== signature) throw new Error('该批次已提交，不能修改奖励或名单');
    } else await ref.set({ data: { admin: admin.email, type: 'batchAirdropReward', batchId: event.batchId, fingerprint: signature, payload, timestamp: new Date() } });
  });
  const slice = ids.slice(cursor, cursor + 25);
  const items = await issueSlice(db, slice, payload, admin, id, event.batchId);
  return { total: ids.length, items, nextCursor: cursor + slice.length, hasMore: cursor + slice.length < ids.length };
}
module.exports = { runBatch, validate, batchDocId, fingerprint, issueSlice };
