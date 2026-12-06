const { findAdmin, isActive } = require('./auth');
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
    const wxContext = cloud.getWXContext();
    const openid = wxContext.FROM_OPENID || wxContext.OPENID;
    const { activityId } = event;

    if (!openid) return { code: -401, msg: '获取微信鉴权失败' };
    if (!activityId) return { code: -1, msg: '缺少活动ID' };

    try {
        const userRes = await db.collection('users').where({ _openid: openid }).get();
        if (userRes.data.length !== 1) {
            return { code: -403, msg: '用户不存在' };
        }

        const user = userRes.data[0];
        if (user.isBanned || !isActive(await findAdmin(db, user.email))) {
            return { code: -403, msg: '非活动管理员' };
        }

        const submitterEmail = user.email || '';
        const existingRes = await db.collection('approve_queue').where({
            activityId,
            submittedBy: submitterEmail
        }).count();

        if (existingRes.total > 0) {
            const doc = await db.collection('approve_queue').where({
                activityId,
                submittedBy: submitterEmail
            }).get();
            const submittedAt = doc.data[0]?.createdAt
                ? new Date(doc.data[0].createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
                : '未知时间';
            return { code: 0, exists: true, submittedAt };
        }

        return { code: 0, exists: false };
    } catch (err) {
        console.error(err);
        return { code: -1, msg: 'DB Error' };
    }
};
