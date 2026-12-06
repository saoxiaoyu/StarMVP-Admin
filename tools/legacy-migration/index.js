const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const FIELD_MAP = {
  created_at:   'createdAt',
  updated_at:   'updatedAt',
  deleted_at:   'deletedAt',
  deleted_by:   'deletedBy',
  submitted_at: 'submittedAt',
  submitted_by: 'submittedBy',
  checked_in_at:'checkedInAt',
  approved_at:  'approvedAt',
  approved_by:  'approvedBy',
  star_reward:  'starReward',
  student_id:   'studentId',
  avatar_url:   'avatarUrl',
  activity_id:  'activityId',
  activity_name:'activityName',
  badge_id:     'badgeId',
  expire_at:    'expireAt',
};
const COLLECTIONS = [
  'activities',
  'users',
  'badges',
  'approve_queue',
  'admins',
  'checkin_logs',
  'points_history',
  'admin_sessions',
  'verify_codes',
  'operation_logs',
  'ladder_cache',
];
async function migrateCollection(collectionName, dryRun = false) {
  const MAX_LIMIT = 100;
  const oldFieldNames = Object.keys(FIELD_MAP);
  let totalScanned = 0;
  let totalMigrated = 0;
  const migratedDetails = [];
  let hasMore = true;
  let skip = 0;

  while (hasMore) {
    const res = await db.collection(collectionName)
      .skip(skip)
      .limit(MAX_LIMIT)
      .get();

    const docs = res.data;
    if (docs.length === 0) {
      hasMore = false;
      break;
    }

    totalScanned += docs.length;

    for (const doc of docs) {
      const updateData = {};
      const removeFields = {};
      let needsUpdate = false;

      for (const oldName of oldFieldNames) {
        if (doc.hasOwnProperty(oldName)) {
          const newName = FIELD_MAP[oldName];

          if (!doc.hasOwnProperty(newName)) {
            updateData[newName] = doc[oldName];
          }
          removeFields[oldName] = _.remove();
          needsUpdate = true;
        }
      }

      if (needsUpdate) {
        totalMigrated++;
        migratedDetails.push({
          _id: doc._id,
          fields: Object.keys(removeFields),
        });

        if (!dryRun) {
          await db.collection(collectionName).doc(doc._id).update({
            data: {
              ...updateData,
              ...removeFields,
            },
          });
        }
      }
    }

    if (docs.length < MAX_LIMIT) {
      hasMore = false;
    } else {
      skip += MAX_LIMIT;
    }
  }

  return {
    collection: collectionName,
    totalScanned,
    totalMigrated,
    migratedDetails,
  };
}

exports.main = async (event) => {
  const { dryRun = true, collections } = event;
  const targetCollections = collections || COLLECTIONS;

  console.log(`[migrateFieldNames] 开始${dryRun ? '预览' : '执行'}迁移`);
  console.log(`[migrateFieldNames] 目标集合: ${targetCollections.join(', ')}`);

  const results = [];

  for (const collectionName of targetCollections) {
    try {
      const result = await migrateCollection(collectionName, dryRun);
      results.push(result);
      console.log(
        `[${collectionName}] 扫描 ${result.totalScanned} 条, ` +
        `需迁移 ${result.totalMigrated} 条`
      );
    } catch (err) {
      results.push({
        collection: collectionName,
        error: err.message,
      });
      console.error(`[${collectionName}] 迁移出错:`, err);
    }
  }

  const summary = {
    mode: dryRun ? 'DRY_RUN (预览模式，未实际修改)' : 'EXECUTED (已执行迁移)',
    totalCollections: targetCollections.length,
    totalMigrated: results.reduce((sum, r) => sum + (r.totalMigrated || 0), 0),
    results,
  };

  console.log('[migrateFieldNames] 迁移完成:', JSON.stringify(summary, null, 2));
  return summary;
};
