const cloud = require('wx-server-sdk');

cloud.init({
    env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
    const wxContext = cloud.getWXContext();
    const openid = wxContext.FROM_OPENID || wxContext.OPENID;

    if (!openid) {
        return { code: -1, msg: '获取微信鉴权失败' };
    }

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    try {
        const historyRes = await db.collection('points_history')
            .where({
                _openid: openid,
                createdAt: _.gte(sevenDaysAgo)
            })
            .orderBy('createdAt', 'desc')
            .limit(100)
            .get();

        return {
            code: 0,
            data: historyRes.data
        };
    } catch (err) {
        console.error('getPointsHistory failed', err);
        return {
            code: -1,
            msg: err.message
        };
    }
};
