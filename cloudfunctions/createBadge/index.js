const { verifyAdmin } = require('./auth');
const cloud = require('wx-server-sdk');
const crypto = require('crypto');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
async function optionalDoc(ref) {
  try { return (await ref.get()).data || null; }
  catch (err) { if (/not exist|not found|DOCUMENT_NOT_EXIST/i.test(err.message || err.errMsg || '')) return null; throw err; }
}
exports.main = async event => {
  const verified = await verifyAdmin(db, event.adminToken);
  if (verified.error) return verified.error;
  if (!event.adminToken) return { code: -401, msg: '请先登录' };
  try {
    const sessions = { data: [verified.admin] };
    if (!sessions.data.length) return { code: -401, msg: '登录已过期' };
    const admin = sessions.data[0];
    if (admin.role !== 'super') return { code: -403, msg: '仅超级管理员可以锻造徽章' };
    const { badgeId, imgUrl, rarity } = event;
    const name = typeof event.name === 'string' ? event.name.trim() : '';
    const motto = typeof event.motto === 'string' ? event.motto.trim() : '';
    if (typeof badgeId !== 'string' || !/^badge_custom_[a-zA-Z0-9_-]{1,100}$/.test(badgeId) || !name || [...name].length > 10 || !motto || [...motto].length > 30 ||
        !Number.isInteger(rarity) || rarity < 1 || rarity > 3 || typeof imgUrl !== 'string' || !imgUrl.startsWith('cloud://')) {
      return { code: -2, msg: '请核对名称（1–10字）、格言（1–30字）、稀有度和图片' };
    }
    const existing = (await db.collection('warehouse').where({ badgeId }).limit(2).get()).data;
    if (existing.length > 1) return { code: -409, msg: '徽章编号存在重复，请联系维护者' };
    const id = existing.length ? existing[0]._id : 'custom_' + crypto.createHash('sha256').update(badgeId).digest('hex').slice(0, 32);
    return await db.runTransaction(async t => {
      const ref = t.collection('warehouse').doc(id);
      const old = await optionalDoc(ref);
      if (old) {
        if (old.source !== 'custom' || old.createdBy !== admin.email || old.name !== name || old.motto !== motto || old.imgUrl !== imgUrl || old.rarity !== rarity) {
          return { code: -409, msg: '此编号已有其他徽章，请刷新核对' };
        }
        return { code: 0, msg: '徽章已锻造完成', data: { badgeId }, repeated: true };
      }
      await ref.set({ data: { badgeId, name, imgUrl, rarity, motto, source: 'custom', totalIssued: 0,
        createdBy: admin.email, createdAt: new Date(), isArchived: false } });
      return { code: 0, msg: '徽章锻造成功', data: { badgeId } };
    });
  } catch (err) { console.error(err); return { code: -1, msg: err.message || '锻造未完成，请重试确认' }; }
};
