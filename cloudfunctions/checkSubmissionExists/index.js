const { verifyAdmin } = require('./auth');

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
  const verified = await verifyAdmin(db, event.adminToken);
  if (verified.error) return verified.error;
    const { adminToken, activityId, submitterEmail } = event;

    if (!adminToken) return { exists: false, code: -401, msg: 'Missing admin token' };
    const sessionRes = { data: [verified.admin] };
    if (sessionRes.data.length === 0) {
        return { exists: false, code: -401, msg: 'Invalid or expired token' };
    }

    if (!activityId || !submitterEmail) {
        return { exists: false, msg: 'Missing parameters' };
    }

    try {
        const res = await db.collection('approve_queue')
            .where({
                activityId,
                submittedBy: db.RegExp({
                    regexp: submitterEmail,
                    options: 'i'
                })
            })
            .orderBy('createdAt', 'desc')
            .limit(1)
            .get();

        if (res.data.length > 0) {
            const dateStr = new Date(res.data[0].createdAt).toLocaleString('zh-CN');
            return { exists: true, submittedAt: dateStr };
        }

        return { exists: false };

    } catch (err) {
        console.error(err);
        return { exists: false, err: err.message };
    }
};
