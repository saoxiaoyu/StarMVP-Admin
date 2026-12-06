const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
    try {
        const res = await db.collection('verify_codes').where({
            expireAt: _.lt(new Date())
        }).remove();

        const sessionRes = await db.collection('admin_sessions').where({
            expireAt: _.lt(new Date())
        }).remove();

        const codesRemoved = res.stats.removed || 0;
        const sessionsRemoved = sessionRes.stats.removed || 0;
        return { code: 0, msg: `清理了 ${codesRemoved} 条过期验证码、${sessionsRemoved} 条过期管理员会话` };
    } catch (err) {
        console.error('清理过期数据失败', err);
        return { code: -1, msg: err.message };
    }
};
