const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
    const wxContext = cloud.getWXContext();
    const openid = wxContext.FROM_OPENID || wxContext.OPENID;

    if (!openid) {
        return { code: -1, msg: '获取微信鉴权失败' };
    }

    try {
        const [userRes, activitiesRes] = await Promise.all([
            db.collection('users').where({ _openid: openid }).get(),
            db.collection('activities').where({ isDeleted: db.command.neq(true) }).orderBy('startDate', 'desc').orderBy('createdAt', 'desc').orderBy('_id', 'desc').limit(10).field({
                title: true, imgUrl: true, startDate: true, endDate: true,
                stars: true, location: true, activityType: true, activityTypeColor: true,
                createdAt: true, badgeId: true
            }).get()
        ]);

        let userInfo = null;
        let myRankInfo = null;

        if (userRes.data.length > 0) {
            userInfo = userRes.data[0];

        }

        return {
            code: 0,
            data: {
                userInfo,
                activities: activitiesRes.data,
                settings: { checkinStarsMin: 1, checkinStarsMax: 5 }
            },
            msg: 'ok'
        };
    } catch (err) {
        console.error(err);
        return { code: -1, msg: err.message };
    }
};
