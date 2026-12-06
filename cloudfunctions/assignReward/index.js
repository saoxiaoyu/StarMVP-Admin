const { verifyAdmin } = require('./auth');
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;
const { getAssignableBadge, issueCustomBadge } = require('./badge-rules');
const E = require('./error-codes');
const { runBatch } = require('./batch-reward');
const { runV2 } = require('./batch-v2');

let xlsx = null;

function extractStudentIdsFromExcelBuffer(buffer) {
  if (!xlsx) xlsx = require('node-xlsx');
  const sheets = xlsx.parse(buffer);
  const idSet = new Set();
  const idRegex = /^\d{6,12}$/;

  for (const sheet of sheets) {
    if (!sheet.data) continue;
    for (const row of sheet.data) {
      if (!Array.isArray(row)) continue;
      for (const cell of row) {
        if (cell === null || cell === undefined) continue;
        const str = String(cell).trim();
        if (idRegex.test(str)) {
          idSet.add(str);
        }
      }
    }
  }
  return Array.from(idSet);
}

exports.main = async (event, context) => {
  const verified = await verifyAdmin(db, event.adminToken);
  if (verified.error) return verified.error;
  const { adminToken, targetType, targetValue, studentIds, fileID, awardType, awardValue, reason } = event;
  if (!adminToken) return { code: E.AUTH_MISSING, msg: 'Missing admin token' };

  const sessionRes = { data: [verified.admin] };

  if (sessionRes.data.length === 0) {
    return { code: E.AUTH_EXPIRED, msg: 'Invalid or expired token' };
  }

  const admin = sessionRes.data[0];
  if (admin.role !== 'super') {
    return { code: E.AUTH_FORBIDDEN, msg: 'No permission' };
  }

  if (targetType === 'localBatchV2') {
    try { return { code: E.OK, data: await runV2(db, event, admin) }; }
    catch (err) { return { code: E.ERR_PARAM, msg: err.message || '批次操作未完成' }; }
  }

  if (!targetType || !['studentId', 'grade', 'excel', 'batchStudents', 'localBatch'].includes(targetType)) {
    return { code: E.ERR_PARAM, msg: '发放方式无效，请更新小程序' };
  }

  if (!awardType || !['stars', 'badges'].includes(awardType)) {
    return { code: E.ERR_PARAM, msg: 'awardType 无效（仅支持 stars / badges）' };
  }
  if (awardType === 'stars') {
    if (typeof awardValue !== 'number' || !Number.isInteger(awardValue) || awardValue === 0 || awardValue < -10000 || awardValue > 10000) {
      return { code: E.ERR_PARAM, msg: '星辰奖励数值无效（应为非零整数，范围 -10000 至 10000）' };
    }
  }
  if (awardType === 'badges') {
    if (!awardValue || typeof awardValue !== 'string' || awardValue.trim() === '') {
      return { code: E.ERR_PARAM, msg: '徽章ID不能为空' };
    }
  }

  try {

    if (targetType === 'localBatch') {
      try { return { code: E.OK, data: await runBatch(db, event, admin) }; }
      catch (err) { return { code: E.ERR_PARAM, msg: err.message || '批次处理失败' }; }
    }
    const assignableBadge = awardType === 'badges' ? await getAssignableBadge(db, awardValue) : null;

    if (targetType === 'excel' || targetType === 'batchStudents') {
      let finalStudentIds = [];

      if (fileID) {
        try {
          const downloadRes = await cloud.downloadFile({ fileID });
          const idsFromExcel = extractStudentIdsFromExcelBuffer(downloadRes.fileContent);
          finalStudentIds = idsFromExcel;

          cloud.deleteFile({ fileList: [fileID] }).catch(() => { });
        } catch (excelErr) {
          console.error('Excel parse failed:', excelErr);
          return { code: E.ERR_PARAM, msg: 'Excel文件解析失败，请确保格式为标准的 .xlsx / .xls 文件' };
        }
      } else if (Array.isArray(studentIds) && studentIds.length > 0) {

        finalStudentIds = Array.from(new Set(
          studentIds.map(s => String(s).trim()).filter(s => /^\d{6,12}$/.test(s))
        ));
      }

      if (finalStudentIds.length === 0) {
        return { code: E.ERR_PARAM, msg: '未能解析到有效学号，请检查Excel文件内容是否包含纯数字学号' };
      }

      if (finalStudentIds.length > 1000) {
        return { code: E.BIZ_LIMIT, msg: `单次批量发放最多支持 1000 人，当前解析出 ${finalStudentIds.length} 人，请拆分后重试` };
      }

      const CHUNK_SIZE = 50;
      let matchedCount = 0;
      let matchedOpenids = [];
      const matchedIdSet = new Set();
      const allFoundUsers = [];

      for (let i = 0; i < finalStudentIds.length; i += CHUNK_SIZE) {
        const chunk = finalStudentIds.slice(i, i + CHUNK_SIZE);
        const usersRes = await db.collection('users').where({
          studentId: _.in(chunk)
        }).get();

        if (usersRes.data && usersRes.data.length > 0) {
          usersRes.data.forEach(u => {
            matchedIdSet.add(u.studentId);
            matchedOpenids.push(u._openid);
            allFoundUsers.push(u);
          });

          if (awardType === 'stars') {

            await db.collection('users').where({
              studentId: _.in(chunk)
            }).update({
              data: {
                stars: _.inc(awardValue),
                currentStars: _.inc(awardValue)
              }
            });

            const historyDocs = usersRes.data.map(u => ({
              _openid: u._openid,
              studentId: u.studentId,
              amount: awardValue,
              reason: reason || '管理员批量空投星辰',
              createdAt: new Date()
            }));

            for (const doc of historyDocs) {
              await db.collection('points_history').add({ data: doc });
            }
            matchedCount += usersRes.data.length;
          } else if (awardType === 'badges') {
            for (const u of usersRes.data) {
              const success = await issueCustomBadge(db, u._id, assignableBadge);
              if (success) matchedCount++;
            }
          }
        }
      }

      const unmatchedList = finalStudentIds.filter(id => !matchedIdSet.has(id));

      await db.collection('operation_logs').add({
        data: {
          admin: admin.email,
          type: 'batchAirdropReward',
          payload: {
            targetType,
            totalStudents: finalStudentIds.length,
            matchedStudents: matchedCount,
            unmatchedCount: unmatchedList.length,
            awardType,
            awardValue,
            reason
          },
          affected: matchedCount,
          timestamp: new Date()
        }
      });

      return {
        code: E.OK,
        data: {
          total: finalStudentIds.length,
          updated: matchedCount,
          unmatched: unmatchedList
        }
      };
    }

    if (!targetValue || typeof targetValue !== 'string' || targetValue.trim() === '') {
      return { code: E.ERR_PARAM, msg: 'targetValue 不能为空' };
    }

    let query = {};
    if (targetType === 'studentId') {
      query.studentId = targetValue.trim();
    } else if (targetType === 'grade') {
      query.grade = targetValue.trim();
    } else {
      return { code: E.ERR_UNKNOWN, msg: 'Invalid target type' };
    }

    let updatedCount = 0;

    if (awardType === 'stars') {
      const updateData = {
        stars: _.inc(awardValue),
        currentStars: _.inc(awardValue)
      };

      const fetchUpdateUsers = await db.collection('users').where(query).get();
      if (fetchUpdateUsers.data && fetchUpdateUsers.data.length > 0) {
        const historyLogs = fetchUpdateUsers.data.map(u => ({
          _openid: u._openid,
          studentId: u.studentId,
          amount: awardValue,
          reason: reason || '管理员手动分发星辰',
          createdAt: new Date()
        }));

        for (let log of historyLogs) {
          await db.collection('points_history').add({ data: log });
        }
      }

      const { stats } = await db.collection('users').where(query).update({
        data: updateData
      });
      updatedCount = stats.updated;

    } else if (awardType === 'badges') {
      const usersToUpdate = await db.collection('users').where(query).get();

      for (const u of usersToUpdate.data) {
        const success = await issueCustomBadge(db, u._id, assignableBadge);
        if (success) {
          updatedCount++;
        }
      }
    }

    await db.collection('operation_logs').add({
      data: {
        admin: admin.email,
        type: 'assignReward',
        payload: { targetType, targetValue, awardType, awardValue, reason },
        affected: updatedCount,
        timestamp: new Date()
      }
    });

    return { code: E.OK, data: { updated: updatedCount } };
  } catch (err) {
    console.error(err);
    return { code: E.ERR_UNKNOWN, msg: err.message || '发放失败，请稍后重试' };
  }
};
