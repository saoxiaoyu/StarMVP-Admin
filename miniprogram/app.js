const { cloudEnvId } = require('./config');

function checkAppUpdate() {
  if (!wx.canIUse || !wx.canIUse('getUpdateManager')) return;
  try {
    const updateManager = wx.getUpdateManager();
    updateManager.onCheckForUpdate((res) => {
      if (res && res.hasUpdate) {
        console.log('[UpdateManager] New version detected');
      }
    });
    updateManager.onUpdateReady(() => {
      wx.showModal({
        title: '更新提示',
        content: '新版本已就绪，是否立即重启体验？',
        showCancel: false,
        success: (res) => {
          if (res.confirm) {
            updateManager.applyUpdate();
          }
        }
      });
    });
    updateManager.onUpdateFailed(() => {
      wx.showToast({ title: '新版本下载失败，请稍后重试', icon: 'none' });
    });
  } catch (e) {
    console.warn('[UpdateManager] error:', e);
  }
}

App({
  globalData: {
    env: cloudEnvId,
    adminToken: null,
    adminRole: null,
    adminInfo: null,

    launchData: null,
    launchDataReady: null,

    warehouseCache: null,
    warehouseCacheTime: 0,
  },

  onLaunch() {
    const startedAt = Date.now();
    const metrics = this.globalData.startupMetrics = { startedAt };
    let step = Date.now();
    if (!wx.cloud) {
      console.error("请使用 2.2.3 或以上的基础库以使用云能力");
      return;
    }

    if (this.globalData.env) wx.cloud.init({
      env: this.globalData.env,
      traceUser: true,
    });

    metrics.cloudInitDispatchMs = Date.now() - step;
    step = Date.now();

    const token = wx.getStorageSync('adminToken');
    const role = wx.getStorageSync('adminRole');
    const info = wx.getStorageSync('adminInfo');
    metrics.storageMs = Date.now() - step;
    if (token) {
      this.globalData.adminToken = token;
      this.globalData.adminRole = role;
      if (info) this.globalData.adminInfo = info;

      this.globalData.launchDataReady = new Promise(resolve => setTimeout(() => resolve(this.preloadData(token)), 0));
    }
    metrics.onLaunchMs = Date.now() - startedAt;
    setTimeout(() => { const t = Date.now(); checkAppUpdate(); metrics.updateManagerMs = Date.now() - t; }, 0);
  },

  async preloadData(token) {
    try {
      const start = Date.now();
      if (this.globalData.adminToken !== token) return null;
      const res = await require('./utils/request').callAdminFunction({ name: 'getAdminLaunchData' });
      const metrics = this.globalData.startupMetrics || (this.globalData.startupMetrics = {});
      metrics.launchDataMs = Date.now() - start;

      if (res.result && res.result.code === 0) {
        this.globalData.launchData = res.result.data;
        this.globalData.adminRole = res.result.data.role;
        wx.setStorageSync('adminRole', res.result.data.role);
        if (res.result.data.email) {
          this.globalData.adminInfo = { ...(this.globalData.adminInfo || {}), email: res.result.data.email, role: res.result.data.role };
          wx.setStorageSync('adminInfo', this.globalData.adminInfo);
        }
        return res.result.data;
      }
    } catch (err) {

      if (!err.stale) console.warn('[Admin preload] failed:', err);
    }
    return null;
  },

  setAdminSession(info) {
    this._sessionEpoch = (this._sessionEpoch || 0) + 1;
    this._authPrompt = false;
    this.invalidateWarehouseCache();
    this.globalData.launchData = null;
    this.globalData.launchDataReady = null;
    Object.assign(this.globalData, { adminToken: info.token, adminRole: info.role, adminInfo: info });
  },

  invalidateWarehouseCache() {
    this._warehouseVersion = (this._warehouseVersion || 0) + 1;
    this.globalData.warehouseCache = null;
    this.globalData.warehouseCacheTime = 0;
  },

  async getWarehouseCached(forceRefresh = false, includeArchived = false) {
    const token = this.globalData.adminToken || wx.getStorageSync('adminToken');
    if (this._warehouseToken !== token) {
      this._warehouseToken = token;
      this.invalidateWarehouseCache();
    }
    const select = rows => includeArchived ? rows : rows.filter(item => !item.isArchived);
    const fresh = this.globalData.warehouseCache && Date.now() - this.globalData.warehouseCacheTime < 30000;
    if (!forceRefresh && fresh) return select(this.globalData.warehouseCache);
    if (!forceRefresh && this._warehouseFlight && this._warehouseFlight.token === token) {
      return select(await this._warehouseFlight.promise);
    }

    const previous = this._warehouseFlight;
    if (forceRefresh) this.invalidateWarehouseCache();
    const version = this._warehouseVersion || 0;
    const flight = { token, promise: null };
    flight.promise = (async () => {
      if (previous) await previous.promise.catch(() => {});
      const { callAdminFunction } = require('./utils/request');
      const rows = [];
      const seen = new Set();
      let offset = 0;
      while (true) {
        if (this._warehouseToken !== token) throw new Error('管理员账号已变更，请重新加载');
        const res = await callAdminFunction({
          name: 'getWarehouse',
          data: { source: 'custom', includeArchived: true, offset, limit: 100 }
        });
        const result = res.result;
        if (!result || result.code !== 0 || !Array.isArray(result.data)) {
          throw new Error((result && result.msg) || '徽章列表加载失败');
        }
        result.data.forEach(item => {
          if (item.source === 'custom' && /^badge_custom_/.test(item.badgeId || '') && !seen.has(item.badgeId)) {
            seen.add(item.badgeId);
            rows.push(item);
          }
        });
        if (!result.hasMore) break;
        if (!result.data.length) throw new Error('徽章分页数据异常，请重试');
        offset += result.data.length;
      }
      if (this._warehouseVersion === version && this._warehouseToken === token) {
        this.globalData.warehouseCache = rows;
        this.globalData.warehouseCacheTime = Date.now();
      }
      return rows;
    })();
    this._warehouseFlight = flight;
    try {
      return select(await flight.promise);
    } finally {
      if (this._warehouseFlight === flight) this._warehouseFlight = null;
    }
  },
});
