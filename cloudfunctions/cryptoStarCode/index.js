const cloud = require('wx-server-sdk');
const CryptoJS = require('crypto-js');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const SECRET_KEY = process.env.STAR_CODE_SECRET;

exports.main = async (event, context) => {
  if (!SECRET_KEY) return { code: -1, msg: '星码密钥未配置' };
  const { action, payload } = event;

  if (action === 'encrypt') {
    if (!payload) return { code: -1, msg: 'Missing payload' };

    if (!/^\d{10}$/.test(payload)) {
      return { code: -1, msg: '学号格式无效，需为10位纯数字' };
    }

    try {

      const plainText = `${payload}|${Date.now()}`;
      const encrypted = CryptoJS.AES.encrypt(plainText, SECRET_KEY).toString();
      return { code: 0, data: encrypted };
    } catch (err) {
      console.error('Encrypt error:', err);
      return { code: -1, msg: 'Encrypt error' };
    }
  }

  if (action === 'decrypt') {
    if (!payload) return { code: -1, msg: 'Missing payload' };
    try {
      const bytes = CryptoJS.AES.decrypt(payload, SECRET_KEY);
      const originalText = bytes.toString(CryptoJS.enc.Utf8);
      if (!originalText) {
        return { code: -1, msg: 'Decrypt failed' };
      }

      const parts = originalText.split('|');
      if (parts.length !== 2) {
        return { code: -1, msg: '无效星码格式' };
      }

      const studentId = parts[0];
      const timestamp = parseInt(parts[1], 10);

      if (!/^\d{10}$/.test(studentId)) {
        return { code: -1, msg: '学号格式无效' };
      }

      if (isNaN(timestamp) || timestamp <= 0) {
        return { code: -1, msg: '时间戳无效' };
      }

      return { code: 0, data: { studentId, timestamp } };
    } catch (err) {
      console.error('Decrypt error:', err);
      return { code: -1, msg: 'Decrypt error' };
    }
  }

  return { code: -1, msg: 'Unknown action' };
};
