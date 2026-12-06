const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../cloudfunctions');
const modules = {
  "auth.js": ["approveCheckin","archiveBadge","assignReward","checkSubmissionExists","createBadge","getAdminLaunchData","getApproveQueue","manageUsers","manageActivities","publishActivity","scanRedeem","submitApproveQueue","manageAdmin","adminLogin","sendAdminCode","checkUserSubmissionExists"],
  'submit-queue.js': ['submitApproveQueue', 'submitCheckinFromUser'],
  'badge-rules.js': ['assignReward', 'archiveBadge', 'publishActivity', 'manageActivities']
};
for (const [file, destinations] of Object.entries(modules)) {
  for (const name of destinations) fs.copyFileSync(path.join(root, '_shared', file), path.join(root, name, file));
}
console.log('审批和徽章公共模块已同步。');
