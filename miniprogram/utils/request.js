const inflight = new Map();
const reads = new Set(['getApproveQueue', 'getActivities', 'getWarehouse', 'getAdminLaunchData']);
const stale = () => Object.assign(new Error('页面或登录身份已变化'), { stale: true });
function invalidateSession(app, message) {
  if (app._authPrompt) return;
  app._authPrompt = true;
  app._sessionEpoch = (app._sessionEpoch || 0) + 1;
  Object.assign(app.globalData, { adminToken: null, adminRole: null, adminInfo: null, launchData: null, launchDataReady: null });
  app.invalidateWarehouseCache();
  ['adminToken', 'adminRole', 'adminInfo'].forEach(key => wx.removeStorageSync(key));
  wx.showModal({ title: '登录已失效', content: message || '请重新登录', showCancel: false,
    complete: () => wx.reLaunch({ url: '/pages/login/login', complete: () => { app._authPrompt = false; } }) });
}
async function request(app, token, epoch, options) {
  if (!token) { invalidateSession(app, '请先登录'); throw stale(); }
  const counts = app.globalData.cloudRequestCounts || (app.globalData.cloudRequestCounts = {});
  counts[options.name] = (counts[options.name] || 0) + 1;
  const res = await wx.cloud.callFunction({ name: options.name, data: { ...(options.data || {}), adminToken: token } });
  if (app.globalData.adminToken !== token || (app._sessionEpoch || 0) !== epoch) throw stale();
  const code = res.result && res.result.code;
  if ([-401, 1001, 1002, 1003].includes(code)) { invalidateSession(app, res.result.msg); throw stale(); }
  if (code === -403 || code === 1004) throw new Error(res.result.msg || '当前账号没有此操作权限');
  return res;
}
function callAdminFunction(options) {
  const app = getApp();
  const token = app.globalData.adminToken || wx.getStorageSync('adminToken');
  const epoch = app._sessionEpoch || 0;
  const page = options.page;
  const view = page && (page._viewVersion || 0);
  const isRead = reads.has(options.name) || (options.name === 'manageAdmin' && options.data.action === 'list') ||
    (options.name === 'manageUsers' && options.data.action === 'getUsers') || (options.name === 'manageActivities' && options.data.action === 'getActivities');
  const key = epoch + ':' + token + ':' + options.name + ':' + JSON.stringify(options.data || {});
  let promise = isRead && inflight.get(key);
  if (!promise) {
    promise = request(app, token, epoch, options);
    if (isRead) { inflight.set(key, promise); promise.then(() => inflight.delete(key), () => inflight.delete(key)); }
  }
  return promise.then(res => {
    if (page && (page._disposed || page._visible === false || (page._viewVersion || 0) !== view)) throw stale();
    return res;
  });
}
module.exports = { callAdminFunction, invalidateSession };
