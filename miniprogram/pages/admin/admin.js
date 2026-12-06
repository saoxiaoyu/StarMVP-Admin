const { schoolEmailDomain } = require('../../config');
const { callAdminFunction } = require('../../utils/request');
const { syncTabBar } = require('../../utils/tab-bar');
const pageState = require('../../utils/page-state');
const modal = options => new Promise(resolve => wx.showModal({ ...options, success: resolve, fail: () => resolve({ confirm: false }) }));
Page({
  data: { activeTab: 'add', admins: [], hasLoadedAdmins: false, isLoading: false, isSubmitting: false,
    nonSuperCount: 0, hasMore: false, search: '', loadError: '', busyEmail: '', newStudentId: '', newName: '' },
  onShow() {
    pageState.show(this);
    if (getApp().globalData.adminRole !== 'super') { wx.switchTab({ url: '/pages/users/users' }); return; }
    syncTabBar(this, 4);
    if (this.data.activeTab === 'manage' && (!this._loaded || Date.now() - this._loaded > 30000)) this.fetchAdmins();
  },
  onHide() { pageState.hide(this); this._fetching = null; this.setData({ isLoading: false }); },
  onUnload() { pageState.hide(this); this._disposed = true; },
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (tab === this.data.activeTab) return;
    this.setData({ activeTab: tab });
    if (tab === 'manage' && (!this._loaded || Date.now() - this._loaded > 30000)) this.fetchAdmins();
  },
  onSearchInput(e) { this.setData({ search: e.detail.value }); },
  onSearch() { this._loaded = 0; this.fetchAdmins(); },
  onLoadMore() { if (this.data.hasMore) this.fetchAdmins(true); },
  async fetchAdmins(append = false) {
    append = append === true;
    if (this._fetching) return this._fetching;
    const current = pageState.capture(this);
    const search = append ? this._search || '' : this.data.search.trim();
    const offset = append ? this._offset || 0 : 0;
    this.setData({ isLoading: true, loadError: '' });
    const flight = (async () => {
      try {
        const res = await callAdminFunction({ page: this, name: 'manageAdmin', data: { action: 'list', search, offset, limit: 30 } });
        if (!current()) return;
        const result = res.result;
        if (!result || result.code !== 0) throw new Error((result || {}).msg || '读取失败');
        this._search = search; this._offset = result.nextOffset; this._loaded = Date.now();
        const rows = append ? this.data.admins.concat(result.data) : result.data;
        this.setData({ admins: [...new Map(rows.map(x => [x._id, x])).values()], nonSuperCount: result.total,
          hasMore: !!result.hasMore, hasLoadedAdmins: true });
      } catch (err) { if (current() && !err.stale) this.setData({ loadError: err.message || '读取失败，请刷新重试' }); }
      finally { if (this._fetching === flight) this._fetching = null; if (current()) this.setData({ isLoading: false }); }
    })();
    this._fetching = flight; return flight;
  },
  onInputName(e) { this.setData({ newName: e.detail.value }); },
  onInputStudentId(e) { this.setData({ newStudentId: e.detail.value }); },
  operationId(payload) {
    const key = JSON.stringify(payload);
    if (!this._operation || this._operation.key !== key) this._operation = { key, id: 'admin_' + Date.now() + '_' + Math.random().toString(36).slice(2,12) };
    return this._operation.id;
  },
  async submitAdd() {
    if (this.data.isSubmitting || this.data.busyEmail) return;
    const studentId = this.data.newStudentId.trim(), name = this.data.newName.trim();
    if (!/^\d{6,12}$/.test(studentId) || !name || [...name].length > 30) { wx.showToast({ title: '请核对学号和姓名', icon: 'none' }); return; }
    const payload = { action: 'add', email: studentId + '@' + schoolEmailDomain, name, role: 'activity' };
    this.setData({ isSubmitting: true });
    try {
      const res = await callAdminFunction({ page: this, name: 'manageAdmin', data: { ...payload, requestId: this.operationId(payload) } });
      if (!res.result || res.result.code !== 0) throw new Error((res.result || {}).msg || '授权失败');
      this._operation = null;
      const row = res.result.data;
      const rows = this.data.admins.filter(x => x._id !== row._id);
      if (!this._search || (row.name + row.email).toLowerCase().includes(this._search.toLowerCase())) rows.unshift(row);
      this.setData({ newName: '', newStudentId: '', activeTab: 'manage', admins: rows });
      this._loaded = 0;
      await this.fetchAdmins();
      wx.showToast({ title: '授权成功', icon: 'success' });
    } catch (err) { if (!err.stale) wx.showToast({ title: err.message, icon: 'none' }); }
    finally { if (!this._disposed) this.setData({ isSubmitting: false }); }
  },
  async onRemoveTap(e) {
    if (this.data.busyEmail || this.data.isSubmitting) return;
    const item = e.currentTarget.dataset.item;
    if (!item || item.role === 'super') return;
    const current = pageState.capture(this);
    this.setData({ busyEmail: item.email });
    try {
      const answer = await modal({ title: '确认撤权', content: '撤销「' + (item.name || item.email) + '」的活动管理员权限？以后可重新授权。', confirmText: '撤销授权', confirmColor: '#c64040' });
      if (!answer.confirm || !current()) return;
      const payload = { action: 'remove', email: item.email };
      const res = await callAdminFunction({ page: this, name: 'manageAdmin', data: { ...payload, requestId: this.operationId(payload) } });
      if (!res.result || res.result.code !== 0) throw new Error((res.result || {}).msg || '撤权失败');
      this._operation = null;
      this._offset = Math.max(0, (this._offset || 0) - 1);
      this.setData({ admins: this.data.admins.filter(x => x._id !== item._id), nonSuperCount: Math.max(0, this.data.nonSuperCount - 1) });
      wx.showToast({ title: '已撤销授权', icon: 'success' });
    } catch (err) { if (!err.stale) wx.showToast({ title: err.message, icon: 'none' }); }
    finally { if (!this._disposed) this.setData({ busyEmail: '' }); }
  }
});
