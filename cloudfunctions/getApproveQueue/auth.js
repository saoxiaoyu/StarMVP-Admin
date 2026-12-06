const normalizeEmail = value => String(value || '').trim().toLowerCase();
const versionOf = value => value === undefined ? 0 : value;
async function optionalDoc(ref) {
  try { return (await ref.get()).data || null; }
  catch (err) { if (/not exist|not found|DOCUMENT_NOT_EXIST/i.test(err.message || err.errMsg || '')) return null; throw err; }
}
async function findAdmin(db, email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const escaped = normalized.replace(/[^a-zA-Z0-9_@-]/g, '\\$&');
  const rows = (await db.collection('admins').where({ email: db.RegExp({ regexp: '^\\s*' + escaped + '\\s*$', options: 'i' }) }).limit(2).get()).data;
  if (rows.length > 1) throw new Error('管理员身份不唯一，请先核对授权记录');
  return rows[0] || null;
}
function isActive(admin) { return !!admin && admin.isActive !== false && ['super', 'activity'].includes(admin.role); }
async function verifyAdmin(db, token, requiredRole) {
  if (typeof token !== 'string' || !token) return { error: { code: -401, msg: '请先登录' } };
  try {
    const rows = (await db.collection('admin_sessions').where({ token, expireAt: db.command.gt(new Date()) }).limit(2).get()).data;
    if (rows.length !== 1) return { error: { code: -401, msg: '登录已过期，请重新登录' } };
    const session = rows[0];
    const admin = session.adminId ? await optionalDoc(db.collection('admins').doc(session.adminId)) : await findAdmin(db, session.email);
    const expected = versionOf(session.authVersion);
    if (!isActive(admin) || normalizeEmail(admin.email) !== normalizeEmail(session.email) ||
        !Number.isInteger(expected) || expected < 0 || expected !== versionOf(admin.authVersion)) {
      return { error: { code: -401, msg: '管理员授权已变更，请重新登录' } };
    }
    if (requiredRole && admin.role !== requiredRole) return { error: { code: -403, msg: '当前账号没有此操作权限' } };
    return { admin: { ...admin, email: normalizeEmail(admin.email), adminId: admin._id, authVersion: expected } };
  } catch (err) {
    console.error('[admin auth]', err);
    return { error: { code: -1, msg: '授权校验暂不可用，请重试' } };
  }
}
module.exports = { verifyAdmin, findAdmin, isActive, normalizeEmail, versionOf, optionalDoc };
