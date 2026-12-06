const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const LADDER_FIELDS = {
    nickname: true,
    avatarUrl: true,
    stars: true,
    grade: true,
    studentId: true,
    registeredAt: true,
    _openid: true,
};

exports.main = async (event, context) => {
    console.log('[scheduled-ladder-cache] 开始生成排行快照');

    try {

        const allRes = await db.collection('users')
            .orderBy('stars', 'desc')
            .orderBy('registeredAt', 'asc')
            .limit(100)
            .field(LADDER_FIELDS)
            .get();

        const grades = ['2022', '2023', '2024', '2025', '2026'];
        const gradeResults = {};

        for (const grade of grades) {
            const res = await db.collection('users')
                .where({ grade })
                .orderBy('stars', 'desc')
                .orderBy('registeredAt', 'asc')
                .limit(50)
                .field(LADDER_FIELDS)
                .get();
            gradeResults[grade] = res.data;
        }

        const cacheCollection = db.collection('ladder_cache');
        const existing = await cacheCollection.where({ _id: 'latest' }).count();

        const cacheDoc = {
            allRank: allRes.data,
            gradeRank: gradeResults,
            updatedAt: db.serverDate(),
            totalUsers: allRes.data.length,
        };

        if (existing.total > 0) {
            await cacheCollection.doc('latest').update({ data: cacheDoc });
        } else {
            await cacheCollection.add({ data: { _id: 'latest', ...cacheDoc } });
        }

        const msg = `排行快照已更新: 总榜 ${allRes.data.length} 人, ${grades.length} 个年级`;
        console.log('[scheduled-ladder-cache]', msg);
        return { code: 0, msg };
    } catch (err) {
        console.error('[scheduled-ladder-cache] 失败:', err);
        return { code: -1, msg: err.message };
    }
};
