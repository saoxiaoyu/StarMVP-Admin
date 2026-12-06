const SCHOOL_EMAIL_DOMAIN = (process.env.SCHOOL_EMAIL_DOMAIN || '').trim().toLowerCase();
const cloud = require('wx-server-sdk');
const crypto = require('crypto');
const { verifyAdmin, findAdmin, normalizeEmail, versionOf, optionalDoc, isActive } = require('./auth');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const hash = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);
exports.main = async event => {
  const verified = await verifyAdmin(db, event.adminToken, 'super');
  if (verified.error) return verified.error;
  const actor = verified.admin;
  const { action } = event;
  if (!['list', 'add', 'remove', 'update'].includes(action)) return { code: -2, msg: '操作类型无效' };
  try {
    if (action === 'list') {
      const offset = Math.max(0, Math.floor(Number(event.offset) || 0));
      const limit = Math.min(50, Math.max(1, Math.floor(Number(event.limit) || 30)));
      const search = String(event.search || '').trim().slice(0, 40);
      const base = { isActive: db.command.neq(false), role: 'activity' };
      const escaped = search.replace(/[^a-zA-Z0-9_@\u4e00-\u9fff-]/g, '\\$&');
      const pattern = search ? db.RegExp({ regexp: escaped, options: 'i' }) : null;
      const filter = search ? db.command.and([base, db.command.or([{ name: pattern }, { email: pattern }])]) : base;
      const query = () => db.collection('admins').where(filter);
      const [page, count] = await Promise.all([
        query().orderBy('createdAt', 'desc').orderBy('_id', 'asc').skip(offset).limit(limit + 1)
          .field({ email: true, role: true, name: true, createdAt: true }).get(), query().count()
      ]);
      const data = page.data.slice(0, limit);
      return { code: 0, data, total: count.total, hasMore: page.data.length > limit, nextOffset: offset + data.length };
    }
    const email = normalizeEmail(event.email);
    const [studentId, domain, extra] = email.split('@');
    if (!SCHOOL_EMAIL_DOMAIN || !/^\d{6,12}$/.test(studentId) || domain !== SCHOOL_EMAIL_DOMAIN || extra !== undefined) return { code: -2, msg: '请填写有效的教育邮箱' };
    const name = typeof event.name === 'string' ? event.name.trim() : '';
    if ((action === 'add' || (action === 'update' && event.name !== undefined)) && (!name || [...name].length > 30)) return { code: -2, msg: '姓名应为 1–30 字' };
    if (event.role && !['activity', 'super'].includes(event.role)) return { code: -2, msg: '角色无效' };
    const target = await findAdmin(db, email);
    if (email === actor.email || (target && target.role === 'super')) return { code: -403, msg: '此入口不能修改超级管理员授权' };
    if (action === 'add' && event.role && event.role !== 'activity') return { code: -403, msg: '此入口仅添加活动管理员' };
    if (action !== 'add' && !target) return { code: -404, msg: '管理员不存在' };
    const users = (await db.collection('users').where({ studentId: email.split('@')[0] }).limit(2).get()).data;
    if (users.length > 1 || (action === 'add' && users.length !== 1)) return { code: -2, msg: '请先核对该学号的注册账户' };
    const id = target ? target._id : 'admin_' + hash(email);
    const requestId = event.requestId || crypto.randomBytes(16).toString('hex');
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(requestId)) return { code: -2, msg: '请求编号无效' };
    const receiptId = 'admin_op_' + hash(actor.email + ':' + requestId);
    const fingerprint = hash(JSON.stringify({ action, email, name, role: event.role || '' }));
    return await db.runTransaction(async t => {
      const currentActor = await optionalDoc(t.collection('admins').doc(actor.adminId));
      if (!isActive(currentActor) || currentActor.role !== 'super' || versionOf(currentActor.authVersion) !== actor.authVersion) return { code: -401, msg: '管理员授权已变更' };
      const receipt = t.collection('operation_logs').doc(receiptId);
      const previous = await optionalDoc(receipt);
      if (previous) return previous.fingerprint === fingerprint ? previous.result : { code: -2, msg: '请求编号已用于其他操作' };
      const ref = t.collection('admins').doc(id);
      const current = await optionalDoc(ref);
      if (current && (normalizeEmail(current.email) !== email || current.role === 'super')) return { code: -403, msg: '目标授权已变化，请刷新' };
      if (users[0]) {
        const user = await optionalDoc(t.collection('users').doc(users[0]._id));
        if (!user || user.studentId !== email.split('@')[0]) throw new Error('用户身份已变化，请刷新');
      }
      const now = new Date();
      let next;
      if (action === 'remove') {
        next = { ...current, isActive: false, authVersion: versionOf(current.authVersion) + (current.isActive === false ? 0 : 1), updatedAt: now };
      } else if (action === 'add') {
        if (current && isActive(current)) return { code: -2, msg: '该用户已是管理员' };
        next = { ...(current || {}), email, name, role: 'activity', isActive: true,
          authVersion: current ? versionOf(current.authVersion) + 1 : 0,
          createdAt: current && current.createdAt || now, createdBy: current && current.createdBy || actor.email,
          authorizedAt: now, authorizedBy: actor.email, updatedAt: now };
      } else {
        const role = event.role || current.role;
        next = { ...current, ...(event.name !== undefined ? { name } : {}), role,
          authVersion: versionOf(current.authVersion) + (role !== current.role ? 1 : 0), updatedAt: now };
      }
      delete next._id;
      await ref.set({ data: next });
      if (users[0]) await t.collection('users').doc(users[0]._id).update({ data: { activeAdmin: next.isActive !== false } });
      const result = { code: 0, data: { _id: id, email, name: next.name, role: next.role, isActive: next.isActive, createdAt: next.createdAt }, msg: '操作成功' };
      await receipt.set({ data: { type: 'adminAuthorization', admin: actor.email, action, email, fingerprint, result, timestamp: now } });
      return result;
    });
  } catch (err) { console.error(err); return { code: -1, msg: err.message || '操作未完成，请重试' }; }
};
