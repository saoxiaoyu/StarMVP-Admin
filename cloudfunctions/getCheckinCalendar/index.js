const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
    const wxContext = cloud.getWXContext();
    const openid = wxContext.FROM_OPENID || wxContext.OPENID;

    if (!openid) {
        return { code: -1, msg: '获取微信鉴权失败' };
    }

    const { year, month } = event;
    if (!year || !month) {
        return { code: -1, msg: '缺少 year/month 参数' };
    }

    try {

        const startDate = new Date(`${year}-${String(month).padStart(2, '0')}-01T00:00:00+08:00`);
        const endMonth = month === 12 ? 1 : month + 1;
        const endYear = month === 12 ? year + 1 : year;
        const endDate = new Date(`${endYear}-${String(endMonth).padStart(2, '0')}-01T00:00:00+08:00`);

        const logsRes = await db.collection('checkin_logs')
            .where({
                openid,
                checkinAt: _.gte(startDate).and(_.lt(endDate))
            })
            .orderBy('checkinAt', 'asc')
            .limit(31)
            .get();

        const checkinDays = [];
        const seen = {};
        logsRes.data.forEach(log => {
            const d = new Date(log.checkinAt.getTime ? log.checkinAt.getTime() : new Date(log.checkinAt).getTime());
            const bjDate = new Date(d.getTime() + 8 * 60 * 60 * 1000);
            const dateStr = bjDate.toISOString().slice(0, 10);
            if (!seen[dateStr]) {
                seen[dateStr] = true;
                checkinDays.push(dateStr);
            }
        });

        const userRes = await db.collection('users').where({ _openid: openid }).get();
        const streak = userRes.data.length > 0
            ? (userRes.data[0].stats?.consecutiveCheckins || 0)
            : 0;

        return {
            code: 0,
            data: { checkinDays, streak, year, month }
        };
    } catch (err) {
        console.error('getCheckinCalendar failed', err);
        return { code: -1, msg: err.message };
    }
};
