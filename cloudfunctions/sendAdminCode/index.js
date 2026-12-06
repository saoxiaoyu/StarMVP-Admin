const { findAdmin, isActive, normalizeEmail } = require('./auth');

const cloud = require('wx-server-sdk');
const nodemailer = require('nodemailer');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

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

exports.main = async (event, context) => {
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !Number.isInteger(SMTP_PORT) || SMTP_PORT < 1 || SMTP_PORT > 65535) {
    return { code: -1, msg: 'SMTP 邮件服务未配置' };
  }
  const email = normalizeEmail(event.email);

  if (!email) {
    return { code: -1, msg: '请输入邮箱' };
  }

  const adminRecord = await findAdmin(db, email);
  if (!isActive(adminRecord)) {
    return { code: -1, msg: '该邮箱非管理员账号' };
  }

  const limits = await db.collection('verify_codes').where({
    email,
    createdAt: _.gt(new Date(Date.now() - 60000))
  }).get();

  if (limits.data.length > 0) {
    return { code: -1, msg: '发送过于频繁，请1分钟后再试' };
  }

  const code = Math.floor(100000 + Math.random() * 900000).toString();

  await db.collection('verify_codes').add({
    data: {
      email,
      code,
      createdAt: new Date(),
      expireAt: new Date(Date.now() + 10 * 60000)
    }
  });

  try {
    await transporter.sendMail({
      from: SMTP_USER,
      to: email,
      subject: 'StarMvp 管理平台 - 登录验证码',
      text: `您的管理端登录验证码为：${code}，该验证码10分钟内有效。`
    });
    return { code: 0, msg: '发送成功' };
  } catch (err) {
    console.error(err);
    return { code: -1, msg: '邮件发送失败，请稍后重试' };
  }
};
