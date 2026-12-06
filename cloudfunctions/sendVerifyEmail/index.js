const SCHOOL_EMAIL_DOMAIN = (process.env.SCHOOL_EMAIL_DOMAIN || '').trim().toLowerCase();

const cloud = require('wx-server-sdk');
const nodemailer = require('nodemailer');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const SMTP_USER = process.env.SMTP_USER;
const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = Number(process.env.SMTP_PORT || 465);
const SMTP_PASS = process.env.SMTP_PASS;

const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    requireTLS: SMTP_PORT !== 465,
    auth: {
        user: SMTP_USER,
        pass: SMTP_PASS
    }
});

const crypto = require('crypto');
exports.main = async event => {
    if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !Number.isInteger(SMTP_PORT) || SMTP_PORT < 1 || SMTP_PORT > 65535) {
      return { code: -1, msg: 'SMTP 邮件服务未配置' };
    }
    const email = typeof event.email === 'string' ? event.email.trim().toLowerCase() : '';
    if (!SCHOOL_EMAIL_DOMAIN || !/^[a-z0-9._%+-]+@[^@]+$/.test(email) || email.split('@')[1] !== SCHOOL_EMAIL_DOMAIN) return { code: -1, msg: '请输入有效的教育邮箱' };
    const code = String(crypto.randomInt(100000, 1000000));
    const now = new Date();
    let verifyDocId;
    try {
        const limits = await db.collection('verify_codes').where({
            email, createdAt: db.command.gt(new Date(now.getTime() - 60000))
        }).limit(1).get();
        if (limits.data.length) return { code: -1, msg: '发送过于频繁，请 1 分钟后再试' };

        const saved = await db.collection('verify_codes').add({ data: {
            email, code, createdAt: now, expireAt: new Date(now.getTime() + 600000)
        } });
        verifyDocId = saved._id;
        await transporter.sendMail({
            from: SMTP_USER, to: email, subject: '职涯星管家 - 验证码',
            text: `您的验证码为：${code}，10 分钟内有效，可用于注册或登录。请勿将验证码泄露给他人。`
        });
        return { code: 0, msg: '发送成功' };
    } catch (err) {
        console.error('sendVerifyEmail failed', err.message);
        if (verifyDocId) {
            try { await db.collection('verify_codes').doc(verifyDocId).remove(); }
            catch (cleanupError) { console.error('验证码清理失败', cleanupError.message); }
        }
        return { code: -1, msg: '邮件发送失败，请稍后重新获取' };
    }
};
