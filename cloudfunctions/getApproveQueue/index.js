const { verifyAdmin } = require('./auth');
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
  const verified = await verifyAdmin(db, event.adminToken);
  if (verified.error) return verified.error;
    const { adminToken } = event;
    if (!adminToken) return { code: -401, msg: 'Missing admin token' };

    const sessionRes = { data: [verified.admin] };

    if (sessionRes.data.length === 0) {
        return { code: -401, msg: 'Invalid or expired token' };
    }

    const admin = sessionRes.data[0];
    if (admin.role !== 'super') {
        return { code: -403, msg: 'No permission' };
    }

    try {
        const offset = Math.max(0, Math.floor(Number(event.offset) || 0));
        const limit = Math.min(20, Math.max(1, Math.floor(Number(event.limit) || 10)));
        const $ = db.command.aggregate;

        const summary = await db.collection('approve_queue').aggregate()
            .group({ _id: { activityId: '$activityId', status: '$status' }, createdAt: $.max('$createdAt') })
            .addFields({ priority: $.cond({ if: $.eq(['$_id.status', 'pending']), then: 0, else: 1 }) })
            .sort({ priority: 1, createdAt: -1, '_id.activityId': 1, '_id.status': 1 })
            .skip(offset).limit(limit + 1).end();
        const allGroups = summary.list || summary.data || [];
        const groups = allGroups.slice(0, limit);
        const activityIds = [...new Set(groups.map(g => g._id.activityId).filter(Boolean))];
        const activityResult = activityIds.length ? await db.collection('activities')
            .where({ _id: db.command.in(activityIds) }).limit(100).get() : { data: [] };
        const activities = new Map(activityResult.data.map(a => [a._id, a]));
        const adminByEmail = new Map();
        const adminById = new Map();
        let adminCursor = '';
        while (true) {
            const filter = adminCursor ? { _id: db.command.gt(adminCursor) } : {};
            const rows = (await db.collection('admins').where(filter).orderBy('_id', 'asc').limit(100).get()).data;
            rows.forEach(row => {
                const email = String(row.email || '').trim().toLowerCase();
                adminById.set(row._id, row);
                if (email) adminByEmail.set(email, adminByEmail.has(email) ? null : row);
            });
            if (rows.length < 100) break;
            adminCursor = rows[rows.length - 1]._id;
        }
        const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
        const data = [];

        for (let i = 0; i < groups.length; i += 4) {
            const part = await Promise.all(groups.slice(i, i + 4).map(async group => {
                const { activityId, status } = group._id;
                const ids = new Set();
                const submitters = new Map();
                let rawCount = 0;
                const queueIds = [];
                let title = '';
                let cursor = '';
                while (true) {
                    const condition = { activityId, status };
                    if (cursor) condition._id = db.command.gt(cursor);
                    const page = await db.collection('approve_queue').where(condition)
                        .orderBy('_id', 'asc').limit(100)
                        .field({ list: true, activityTitle: true, submittedBy: true, submittedByAdminId: true, submittedByName: true, submitterNameVerified: true }).get();
                    page.data.forEach(queue => {
                        queueIds.push(queue._id);
                        title = title || queue.activityTitle;
                        const email = String(queue.submittedBy || '').trim().toLowerCase();
                        const author = adminById.get(queue.submittedByAdminId) || adminByEmail.get(email);
                        const name = queue.submitterNameVerified && queue.submittedByName ? queue.submittedByName : author && author.name;
                        const label = `${name || '姓名待完善'}（${email.split('@')[0] || '身份待核对'}）`;
                        const key = email || queue.submittedByAdminId || queue._id;
                        submitters.set(key, { email, name: name || '', label });
                        (Array.isArray(queue.list) ? queue.list : []).forEach(item => {
                            const id = String(item && item.studentId || '').trim();
                            if (/^\d{6,12}$/.test(id)) { ids.add(id); rawCount++; }
                        });
                    });
                    if (page.data.length < 100) break;
                    cursor = page.data[page.data.length - 1]._id;
                }
                const rewardedStudents = new Set();
                let logCursor = '';
                while (true) {
                    const condition = { activityId };
                    if (logCursor) condition._id = db.command.gt(logCursor);
                    const logs = (await db.collection('checkin_logs').where(condition).orderBy('_id', 'asc').limit(100).field({ studentId: true }).get()).data;
                    logs.forEach(log => { if (log.studentId) rewardedStudents.add(String(log.studentId).trim()); });
                    if (logs.length < 100) break;
                    logCursor = logs[logs.length - 1]._id;
                }
                const alreadyRewardedCount = [...ids].filter(id => rewardedStudents.has(id)).length;
                const activity = activities.get(activityId);
                return {
                    _id: `${activityId}_${status}`, activityId, status, queueIds,
                    activityTitle: (activity && activity.title) || title || '活动已删除',
                    isEnded: !!(activity && activity.endDate && today > activity.endDate),
                    submittedByName: [...submitters.values()].map(row => row.label).join('、') || '姓名待完善',
                    submitters: [...submitters.values()], duplicateCount: rawCount - ids.size, alreadyRewardedCount,
                    unissuedCount: ids.size - alreadyRewardedCount,
                    listCount: ids.size, createdAt: group.createdAt,
                    _createTimeFormatted: new Date(group.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
                };
            }));
            data.push(...part);
        }
        return { code: 0, data, hasMore: allGroups.length > limit, nextOffset: offset + groups.length };
    } catch (err) {
        console.error(err);
        return { code: -1, msg: '审批列表加载失败，请重试' };
    }
};
