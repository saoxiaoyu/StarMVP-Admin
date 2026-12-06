const { verifyAdmin } = require('./auth');

const cloud = require('wx-server-sdk');

cloud.init({
    env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  const verified = await verifyAdmin(db, event.adminToken);
  if (verified.error) return verified.error;
    const { adminToken, action, filterType, filterValue, userIds, offset = 0, limit = 100 } = event;

    if (!adminToken) return { code: -401, msg: 'Missing admin token' };

    const sessionRes = { data: [verified.admin] };

    if (sessionRes.data.length === 0) {
        return { code: -401, msg: 'Invalid or expired token' };
    }

    const admin = sessionRes.data[0];
    if (admin.role !== 'super') {
        return { code: -403, msg: '超级管理员才能操作用户管理' };
    }

    try {
        if (action === 'getUsers') {
            const offset = Math.max(0, Math.floor(Number(event.offset) || 0));
            const pageLimit = Math.min(50, Math.max(1, Math.floor(Number(event.limit) || 50)));
            if (!['studentId','grade'].includes(filterType) || typeof filterValue !== 'string' || !/^\d{1,12}$/.test(filterValue)) return { code: -2, msg: '请输入有效的数字查询条件' };
            let query = {};
            if (filterType === 'studentId' && filterValue) {

                query = { studentId: filterValue.length === 10 ? filterValue : db.RegExp({ regexp: '^' + filterValue, options: '' }) };
            } else if (filterType === 'grade' && filterValue) {

                let searchGrade = filterValue;
                if (searchGrade.length === 2) {
                    searchGrade = '20' + searchGrade;
                }
                query = { grade: searchGrade };
            }

            const res = await db.collection('users')
                .where(query)
                .orderBy('studentId', 'asc').orderBy('_id', 'asc')
                .skip(offset)
                .limit(pageLimit + 1)
                .field({
                    nickname: true, studentId: true, email: true, grade: true,
                    stars: true, avatarUrl: true, activeAdmin: true, _openid: true,
                    registeredAt: true
                })
                .get();

            const hasMore = res.data.length > pageLimit;
            const data = hasMore ? res.data.slice(0, pageLimit) : res.data;

            return { code: 0, data, hasMore };
        }

        if (action === 'deleteUsers') {
            let query = {};

            if (userIds && userIds.length > 0) {
                query = { _id: _.in(userIds) };
            } else if (filterType === 'studentId' && filterValue) {
                query = { studentId: filterValue };
            } else if (filterType === 'grade' && filterValue) {
                let searchGrade = filterValue;
                if (searchGrade.length === 2) {
                    searchGrade = '20' + searchGrade;
                }
                query = { grade: searchGrade };
            } else {
                return { code: -1, msg: '缺少删除条件' };
            }

            const res = await db.collection('users').where(query).remove();

            return {
                code: 0,
                msg: `成功删除 ${res.stats.removed} 个用户`,
                removedCount: res.stats.removed
            };
        }

        return { code: -1, msg: '未知的操作' };
    } catch (err) {
        console.error(err);
        return { code: -1, msg: err.message };
    }
};
