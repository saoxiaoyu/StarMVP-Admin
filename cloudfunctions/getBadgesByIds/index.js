const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
    const { badgeIds } = event;

    if (!badgeIds || !Array.isArray(badgeIds) || badgeIds.length === 0) {
        return { code: -1, msg: '参数错误：需要提供 badgeIds 数组' };
    }

    if (badgeIds.length > 50) {
        return { code: -1, msg: '单次最多查询 50 个徽章' };
    }

    try {
        const res = await db.collection('warehouse')
            .where({
                badgeId: _.in(badgeIds)
            })
            .field({
                badgeId: true,
                name: true,
                motto: true,
                rarity: true,
                imgUrl: true,
                isArchived: true
            })
            .get();

        return { code: 0, data: res.data, msg: 'ok' };
    } catch (err) {
        console.error(err);
        return { code: -1, msg: err.message };
    }
};
