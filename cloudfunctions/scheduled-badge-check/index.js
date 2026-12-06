const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const { issueBadgeIfNotOwned } = require('./issue-badge');

exports.main = async (event, context) => {
    const now = new Date();
    const results = [];

    try {

        return { code: 0, msg: 'Scheduled check completed', issued: results.length, details: results };

    } catch (err) {
        console.error('Scheduled Badge Check Error:', err);
        return { code: -1, msg: err.message };
    }
};
