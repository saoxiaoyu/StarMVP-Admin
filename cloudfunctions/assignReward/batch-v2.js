const crypto = require('crypto');
const { optionalDoc } = require('./auth');
const { validate, batchDocId, fingerprint, issueSlice } = require('./batch-reward');
const LEASE_MS = 120000;
function summary(batch) {
  const items = Object.values(batch.results || {});
  return { version: 2, batchId: batch.batchId, state: batch.state, attempt: batch.attempt,
    total: batch.payload.studentIds.length, processed: items.length, remaining: batch.queue.length - batch.cursor,
    updated: items.filter(x => x.status === 'success').length, skipped: items.filter(x => x.status === 'skipped').length,
    unmatched: items.filter(x => x.status === 'unmatched').map(x => x.studentId),
    failed: items.filter(x => x.status === 'failed'), awardType: batch.payload.awardType, awardValue: batch.payload.awardValue, reason: batch.payload.reason,
    busy: !!batch.lease && batch.lease.until > Date.now() };
}
async function runV2(db, event, admin) {
  const { batchId, action } = event;
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(batchId || '') || !['create','process','status','retry','close'].includes(action)) throw new Error('批次参数无效');
  const id = batchDocId(admin.email, batchId);
  const read = async t => {
    const b = await optionalDoc(t.collection('operation_logs').doc(id));
    if (!b || b.version !== 2 || b.admin !== admin.email) throw new Error('批次不存在或协议不匹配');
    return b;
  };
  if (action === 'create') {
    const payload = validate(event), signature = fingerprint(payload);
    const b = await db.runTransaction(async t => {
      const ref = t.collection('operation_logs').doc(id), old = await optionalDoc(ref);
      if (old) { if (old.version !== 2 || old.fingerprint !== signature) throw new Error('该批次已提交，不能修改名单或奖励'); return old; }
      const next = { version: 2, type: 'batchAirdropReward', admin: admin.email, batchId, fingerprint: signature, payload,
        state: 'ready', attempt: 0, queue: payload.studentIds, cursor: 0, results: {}, lease: null, timestamp: new Date() };
      await ref.set({ data: next }); return next;
    });
    return summary(b);
  }
  if (action === 'status') return summary(await read(db));
  if (action === 'retry' || action === 'close') {
    const b = await db.runTransaction(async t => {
      const current = await read(t);
      if (current.lease && current.lease.until > Date.now()) throw new Error('当前一段仍在处理中，请稍后查询');
      if (action === 'close') {
        if (current.cursor < current.queue.length) throw new Error('请先继续处理，确认全部结果后再结束');
        current.state = 'closed';
      } else {
        if (!Number.isInteger(event.expectedAttempt) || event.expectedAttempt < 0) throw new Error('重试轮次无效');
        if (current.attempt > event.expectedAttempt) return current;
        if (current.attempt !== event.expectedAttempt || current.state !== 'partial') throw new Error('当前批次不能重试，请刷新结果');
        current.queue = Object.values(current.results).filter(x => ['failed','unmatched'].includes(x.status)).map(x => x.studentId);
        current.cursor = 0; current.attempt++; current.state = 'ready';
      }
      current.lease = null;
      await t.collection('operation_logs').doc(id).update({ data: { state: current.state, queue: current.queue, cursor: current.cursor, attempt: current.attempt, lease: null } });
      return current;
    }); return summary(b);
  }
  const owner = crypto.randomBytes(16).toString('hex');
  const claimed = await db.runTransaction(async t => {
    const b = await read(t);
    if (['complete','partial','closed'].includes(b.state)) return { batch: b, acquired: false };
    if (b.lease && b.lease.until > Date.now()) return { batch: b, acquired: false };
    b.lease = { owner, until: Date.now() + LEASE_MS };
    await t.collection('operation_logs').doc(id).update({ data: { lease: b.lease } });
    return { batch: b, acquired: true };
  });
  if (!claimed.acquired) return summary(claimed.batch);
  const batch = claimed.batch, slice = batch.queue.slice(batch.cursor, batch.cursor + 25);
  try {
    const items = await issueSlice(db, slice, batch.payload, admin, id, batchId);
    const result = await db.runTransaction(async t => {
      const b = await read(t);
      if (!b.lease || b.lease.owner !== owner || b.attempt !== batch.attempt || b.cursor !== batch.cursor) throw new Error('批次进度已变化，请重新查询');
      items.forEach(item => { b.results[item.studentId] = item; });
      b.cursor += slice.length;
      b.state = b.cursor < b.queue.length ? 'ready' : Object.values(b.results).some(x => ['failed','unmatched'].includes(x.status)) ? 'partial' : 'complete';
      b.lease = null;
      await t.collection('operation_logs').doc(id).update({ data: { results: b.results, cursor: b.cursor, state: b.state, lease: null, updatedAt: new Date() } });
      return b;
    }); return summary(result);
  } catch (err) {

    await db.runTransaction(async t => { const b = await read(t); if (b.lease && b.lease.owner === owner) await t.collection('operation_logs').doc(id).update({ data: { lease: null } }); }).catch(() => {});
    throw err;
  }
}
module.exports = { runV2, summary, LEASE_MS };
