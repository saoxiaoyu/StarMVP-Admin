const crypto = require('crypto');
const normalizeEmail = value => String(value || '').trim().toLowerCase();
const digest = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);

async function optionalDoc(ref) {
  try { return (await ref.get()).data || null; }
  catch (err) {
    if (/not exist|not found|DOCUMENT_NOT_EXIST/i.test(err.message || err.errMsg || '')) return null;
    throw err;
  }
}

async function submitQueue(db, event, identity) {
  const email = normalizeEmail(identity.email);
  if (!email) throw new Error('管理员身份无效');
  const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const admins = await db.collection('admins').where({
    email: db.RegExp({ regexp: '^\\s*' + escaped + '\\s*$', options: 'i' }), isActive: db.command.neq(false)
  }).limit(2).get();
  if (admins.data.length !== 1) throw new Error('管理员授权不存在或不唯一，请联系超级管理员');
  const admin = admins.data[0];
  if (!['super', 'activity'].includes(admin.role)) throw new Error('没有名单提交权限');
  const { activityId, list } = event;
  if (typeof activityId !== 'string' || !activityId || !Array.isArray(list) || !list.length || list.length > 200) {
    throw new Error('请选择活动，单次名单应为 1–200 人');
  }
  const unique = new Map();
  for (const row of list) {
    const studentId = String(row && row.studentId || '').trim();
    if (!/^\d{6,12}$/.test(studentId)) throw new Error('名单中包含无效学号');
    const time = new Date(row.scanTime || Date.now());
    if (!unique.has(studentId)) unique.set(studentId, { studentId, scanTime: Number.isNaN(time.getTime()) ? new Date() : time });
  }
  const ownId = identity.studentId || email.split('@')[0];
  if (/^\d{6,12}$/.test(ownId) && !unique.has(ownId)) unique.set(ownId, { studentId: ownId, scanTime: new Date() });
  const fingerprint = digest(JSON.stringify([...unique.keys()].sort()));

  const legacy = await db.collection('approve_queue').where({ activityId,
    submittedBy: db.RegExp({ regexp: '^\\s*' + escaped + '\\s*$', options: 'i' }) }).limit(1).get();
  const id = legacy.data.length ? legacy.data[0]._id : 'submission_' + digest(activityId + ':' + email);
  return db.runTransaction(async t => {
    const auth = await optionalDoc(t.collection('admins').doc(admin._id));
    if (!auth || auth.isActive === false || !['super', 'activity'].includes(auth.role) || (identity.authVersion !== undefined && (auth.authVersion || 0) !== identity.authVersion)) throw new Error('管理员授权已失效');
    if (identity.userId) {
      const user = await optionalDoc(t.collection('users').doc(identity.userId));
      if (!user || user._openid !== identity.openid || normalizeEmail(user.email) !== email) throw new Error('登录身份已变化，请重新登录');
    }
    const activity = await optionalDoc(t.collection('activities').doc(activityId));
    if (!activity || activity.isDeleted) throw new Error('活动不存在或已删除');
    const ref = t.collection('approve_queue').doc(id);
    const existing = await optionalDoc(ref);
    if (existing) {
      const previous = existing.fingerprint || digest(JSON.stringify([...new Set((existing.list || []).map(r => String(r.studentId || '').trim()))].sort()));
      if (previous !== fingerprint) throw new Error('你已提交过该活动名单，请刷新核对原提交');
      return { code: 0, msg: '该名单已提交，无需重复操作', queueId: id, listSize: (existing.list || []).length, repeated: true };
    }
    await ref.set({ data: { activityId, activityTitle: activity.title, list: [...unique.values()], fingerprint,
      status: 'pending', submittedBy: email, submittedByAdminId: admin._id,
      submittedByName: String(auth.name || '').trim(), submitterNameVerified: true,
      createdAt: new Date(), updatedAt: new Date() } });
    return { code: 0, msg: '提交成功', queueId: id, listSize: unique.size };
  });
}
module.exports = { submitQueue };
