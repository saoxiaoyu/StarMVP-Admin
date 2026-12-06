const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { issueBadgeIfNotOwned } = require('./issue-badge');

exports.main = async (event, context) => {
  const wxContext = cloud.getWXContext();
  const openid = wxContext.FROM_OPENID || wxContext.OPENID;

  if (!openid) {
    return { code: -1, msg: '获取微信鉴权失败，请重试' };
  }

  try {
    const min = 1;
    const max = 5;

    const users = (await db.collection('users').where({ _openid: openid }).limit(2).get()).data;
    if (users.length !== 1) throw new Error('user_not_found');
    const account = users[0];
    const result = await db.runTransaction(async t => {
      const user = (await t.collection('users').doc(account._id).get()).data;
      if (!user || user._openid !== openid || user.isBanned) throw new Error('user_not_found');
      const now = new Date();

      const toBeijingDateStr = (date) => {
        const d = new Date(date.getTime() + 8 * 60 * 60 * 1000);
        return d.toISOString().slice(0, 10);
      };

      const todayStr = toBeijingDateStr(now);
      const lastStr = user.lastCheckin ? toBeijingDateStr(new Date(user.lastCheckin)) : null;

      if (lastStr === todayStr) {
        throw new Error('today_checked');
      }

      const yesterday = new Date(now);
      yesterday.setDate(yesterday.getDate() - 1);
      const yesterdayStr = toBeijingDateStr(yesterday);

      const stats = user.stats || {};
      const currentConsecutive = stats.consecutiveCheckins || 0;
      let newConsecutive;

      if (lastStr === yesterdayStr) {
        newConsecutive = currentConsecutive + 1;
      } else {
        newConsecutive = 1;
      }

      const stars = Math.floor(Math.random() * (max - min + 1)) + min;

      const updateData = {
        stars: db.command.inc(stars),
        currentStars: db.command.inc(stars),
        lastCheckin: now,
        'stats.consecutiveCheckins': newConsecutive
      };
      if (typeof stats.totalActivities !== 'number') {
        updateData['stats.totalActivities'] = 0;
      }

      await t.collection('users').doc(user._id).update({ data: updateData });

      await t.collection('checkin_logs').add({
        data: { openid, studentId: user.studentId, stars, checkinAt: now }
      });

      await t.collection('points_history').add({
        data: { _openid: openid, studentId: user.studentId, amount: stars, reason: '每日签到拾星', createdAt: now }
      });

      return { stars, newConsecutive, user };
    });

    const { stars, newConsecutive, user } = result;

    const beijingHour = (new Date().getUTCHours() + 8) % 24;

    if (newConsecutive >= 7) await issueBadgeIfNotOwned(openid, 'badge_checkin_7');
    if (newConsecutive >= 30) await issueBadgeIfNotOwned(openid, 'badge_checkin_30');

    if (beijingHour >= 23 || beijingHour < 1) await issueBadgeIfNotOwned(openid, 'badge_night_owl');

    return { code: 0, newStars: stars, msg: '签到成功' };

  } catch (err) {
    console.error(err);
    if (err.message === 'today_checked') {
      return { code: -1, msg: '今天已经签到过啦，明天再来~' };
    }
    if (err.message === 'user_not_found') {
      return { code: -1, msg: '未找到用户数据' };
    }
    return { code: -1, msg: '签到异常，请稍后再试' };
  }
};
