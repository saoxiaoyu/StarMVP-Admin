const SCHOOL_EMAIL_DOMAIN = (process.env.SCHOOL_EMAIL_DOMAIN || '').trim().toLowerCase();
const crypto = require('crypto');
const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validEmail = email => !!SCHOOL_EMAIL_DOMAIN && /^[a-z0-9._%+-]+@[^@]+$/.test(email) && email.split('@')[1] === SCHOOL_EMAIL_DOMAIN;
const REGISTERED_MESSAGE = '该教育邮箱已注册，请使用第一次注册的微信登录';

async function optionalDoc(ref) {
  try { return (await ref.get()).data || null; }
  catch (err) {
    if (/not exist|not found|DOCUMENT_NOT_EXIST/i.test(err.message || err.errMsg || '')) return null;
    throw err;
  }
}

async function findEmailUsers(db, email) {
  const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (await db.collection('users').where({
    email: db.RegExp({ regexp: '^\\s*' + escaped + '\\s*$', options: 'i' })
  }).limit(2).get()).data;
}

async function login(db, event, openid) {
  const email = normalizeEmail(event.email);
  const code = String(event.code || '').trim();
  if (!validEmail(email) || !/^\d{6}$/.test(code)) return { code: -2, msg: '请核对教育邮箱和六位验证码' };
  const nickname = typeof event.nickname === 'string' ? event.nickname.trim() : '';
  const avatarUrl = typeof event.avatarUrl === 'string' ? event.avatarUrl : '';
  if (!nickname || !avatarUrl) return { code: -2, msg: '请完善昵称与头像' };
  const localPart = email.split('@')[0];
  const studentId = String(event.studentId || localPart).trim();
  const [byEmail, byWechat, proofRecords] = await Promise.all([
    findEmailUsers(db, email), db.collection('users').where({ _openid: openid }).limit(2).get(),
    db.collection('verify_codes').where({
      email, code, expireAt: db.command.gt(new Date())
    }).limit(1).get()
  ]);
  if (!proofRecords.data.length) return { code: -1, msg: '验证码错误或已过期' };
  if (byWechat.data.length > 1) return { code: -409, msg: '此微信存在重复账户，请联系管理员核对' };
  const candidate = byWechat.data[0] || byEmail.find(user => user._openid === openid);
  if (candidate && normalizeEmail(candidate.email) !== email) {
    return { code: -409, msg: '此微信已绑定其他教育邮箱，请使用原注册邮箱登录' };
  }
  if (!candidate && byEmail.length) return { code: -409, msg: REGISTERED_MESSAGE };
  if (!candidate && !/^\d+$/.test(studentId)) return { code: -2, msg: '请填写有效的数字学号' };

  const userId = candidate ? candidate._id : 'email_' + crypto.createHash('sha256').update(email).digest('hex').slice(0, 40);
  return db.runTransaction(async t => {
    const ref = t.collection('users').doc(userId);
    const user = await optionalDoc(ref);
    if (candidate && !user) return { code: -409, msg: '账户记录已变更，请重新登录' };
    if (user && user._openid !== openid) return { code: -409, msg: REGISTERED_MESSAGE };
    if (user && normalizeEmail(user.email) !== email) return { code: -409, msg: '请使用原注册邮箱登录' };
    if (user && user.isBanned) return { code: -403, msg: '此账户暂不可用，请联系管理员' };
    const challenge = t.collection('verify_codes').doc(proofRecords.data[0]._id);
    const proof = await optionalDoc(challenge);
    if ((!proof || normalizeEmail(proof.email) !== email || proof.code !== code || new Date(proof.expireAt).getTime() <= Date.now())) {
      return { code: -1, msg: '验证码错误或已过期，请重新获取' };
    }
    const data = user ? { email, nickname, avatarUrl, updatedAt: new Date() } : {
      _openid: openid, email, studentId,
      grade: typeof event.grade === 'string' ? event.grade : '20' + studentId.slice(2, 4), nickname, avatarUrl,
      stars: 0, currentStars: 0, level: 1, props: [], badges: [], stats: { totalActivities: 0, consecutiveCheckins: 0 },
      registeredAt: new Date(), isBanned: false
    };
    if (user) await ref.update({ data });
    else await ref.set({ data });
    await challenge.remove();
    const result = { ...(user || {}), ...data, _id: userId };
    return { code: 0, msg: '登录成功', data: { userInfo: result } };
  });
}
module.exports = { login };
