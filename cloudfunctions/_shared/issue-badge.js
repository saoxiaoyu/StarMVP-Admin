const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

async function issueBadgeIfNotOwned(openid, badgeId) {
    try {
        const rows = (await db.collection('users').where({ _openid: openid }).limit(2).get()).data;
        if (rows.length !== 1) return false;
        const userId = rows[0]._id;

        const issued = await db.runTransaction(async transaction => {
            const user = (await transaction.collection('users').doc(userId).get()).data;
            if (!user) return false;
            const owned = user.badges || [];

            if (owned.some(b => b.badgeId === badgeId)) return false;

            const newBadges = [...owned, { badgeId, earnedAt: new Date() }];
            await transaction.collection('users').doc(user._id).update({
                data: { badges: newBadges }
            });

            return true;
        });

        if (!issued) return false;

        try {
            const warehouseRes = await db.collection('warehouse')
                .where({ badgeId })
                .get();

            if (warehouseRes.data.length > 0) {
                await db.collection('warehouse')
                    .where({ badgeId })
                    .update({ data: { totalIssued: _.inc(1) } });
            }
        } catch (err) {
            console.error(`Failed to update warehouse for badge: ${badgeId}`, err);
        }

        return true;
    } catch (err) {
        console.error(`issueBadgeIfNotOwned failed for ${badgeId}:`, err);
        return false;
    }
}

module.exports = { issueBadgeIfNotOwned };
