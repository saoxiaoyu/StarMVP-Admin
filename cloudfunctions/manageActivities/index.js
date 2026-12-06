const { verifyAdmin } = require('./auth');

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const { getAssignableBadge } = require('./badge-rules');
const _ = db.command;

exports.main = async (event, context) => {
  const verified = await verifyAdmin(db, event.adminToken);
  if (verified.error) return verified.error;
    const { adminToken, action } = event;

    if (!adminToken) return { code: -401, msg: 'Missing admin token' };
    const sessionRes = { data: [verified.admin] };
    if (sessionRes.data.length === 0) return { code: -401, msg: 'Invalid or expired token' };
    const admin = sessionRes.data[0];
    if (admin.role !== 'super') return { code: -403, msg: 'Super admin only' };

    try {

        if (action === 'getActivities') {
            const { offset = 0, limit = 20 } = event;
            const res = await db.collection('activities')
                .where({ isDeleted: _.neq(true) })
                .orderBy('createdAt', 'desc')
                .skip(offset)
                .limit(limit)
                .get();
            return { code: 0, data: res.data, total: res.data.length };
        }

        if (action === 'updateActivity') {
            const { activityId, title, description, location, startDate, endDate, stars, imgUrl, rewardBadgeId, oldImgUrl, activityType, activityTypeColor } = event;
            if (!activityId) return { code: -400, msg: 'Missing activityId' };

            if (activityType !== undefined && (typeof activityType !== 'string' || [...activityType.trim()].length > 4)) {
              return { code: -2, msg: '活动分类最多 4 个字' };
            }

            if (title !== undefined && (typeof title !== 'string' || title.length === 0 || title.length > 50)) {
                return { code: -2, msg: '活动标题应为1-50个字符' };
            }
            if (stars !== undefined && (typeof stars !== 'number' || stars < 0 || stars > 100)) {
                return { code: -2, msg: '星辰奖励应为0-100' };
            }
            if (description !== undefined && typeof description === 'string' && description.length > 1000) {
                return { code: -2, msg: '活动描述不能超过1000个字符' };
            }

            if (rewardBadgeId) await getAssignableBadge(db, rewardBadgeId);

            const updateData = {
                title,
                description,
                location,
                startDate,
                endDate,
                stars: stars !== undefined ? stars : 0,
                updatedAt: db.serverDate(),
                updatedBy: admin.email,
            };

            if (rewardBadgeId !== undefined) {
                updateData.badgeId = rewardBadgeId || null;
            }

            if (activityType !== undefined) {
                updateData.activityType = (activityType || '').trim() || '活动';
            }
            if (activityTypeColor !== undefined) {
                updateData.activityTypeColor = activityTypeColor || '#5B6AF5';
            }

            if (imgUrl && oldImgUrl && imgUrl !== oldImgUrl) {
                updateData.imgUrl = imgUrl;
                if (oldImgUrl.startsWith('cloud://')) {
                    try {
                        const deleteRes = await cloud.deleteFile({ fileList: [oldImgUrl] });
                        console.log('Old image deleted:', deleteRes);
                    } catch (e) {
                        console.error('旧封面删除失败（非致命）', e);
                    }
                }
            }

            await db.collection('activities').doc(activityId).update({ data: updateData });
            return { code: 0, msg: '活动更新成功' };
        }

        if (action === 'deleteActivity') {
            const { activityId } = event;
            if (!activityId) return { code: -400, msg: 'Missing activityId' };

            await db.collection('activities').doc(activityId).update({
                data: {
                    isDeleted: true,
                    deletedAt: db.serverDate(),
                    deletedBy: admin.email
                }
            });

            await db.collection('operation_logs').add({
                data: {
                    admin: admin.email,
                    type: 'deleteActivity',
                    payload: { activityId },
                    timestamp: db.serverDate()
                }
            });

            return { code: 0, msg: '活动已删除（可恢复）' };
        }

        return { code: -400, msg: 'Unknown action' };

    } catch (err) {
        console.error('manageActivities error', err);
        return { code: -1, msg: err.message };
    }
};
