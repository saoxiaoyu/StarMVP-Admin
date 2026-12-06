function isCustomBadge(badge) {
  return !!badge && badge.source === 'custom' && typeof badge.badgeId === 'string' && badge.badgeId.startsWith('badge_custom_');
}

async function getAssignableBadge(db, badgeId) {
  if (typeof badgeId !== 'string' || !badgeId.startsWith('badge_custom_')) {
    throw new Error('系统内置徽章不支持空投，请选择自定义徽章');
  }
  const rows = (await db.collection('warehouse').where({ badgeId }).limit(2).get()).data;
  if (rows.length !== 1 || !isCustomBadge(rows[0])) throw new Error('自定义徽章不存在或记录不唯一');
  if (rows[0].isArchived) throw new Error('该徽章已归档，请重新选择');
  return rows[0];
}

async function issueCustomBadge(db, userId, badge) {
  return db.runTransaction(async t => {
    const stockRef = t.collection('warehouse').doc(badge._id);
    const latest = (await stockRef.get()).data;
    if (!isCustomBadge(latest) || latest.isArchived || latest.badgeId !== badge.badgeId) throw new Error('该徽章已不可发放，请刷新列表');
    const userRef = t.collection('users').doc(userId);
    const user = (await userRef.get()).data;
    if (!user) throw new Error('用户不存在');
    const owned = user.badges || [];
    if (owned.some(item => item.badgeId === badge.badgeId)) return false;
    await userRef.update({ data: { badges: [...owned, { badgeId: badge.badgeId, earnedAt: new Date() }] } });
    await stockRef.update({ data: { totalIssued: (latest.totalIssued || 0) + 1 } });
    return true;
  });
}

module.exports = { isCustomBadge, getAssignableBadge, issueCustomBadge };
