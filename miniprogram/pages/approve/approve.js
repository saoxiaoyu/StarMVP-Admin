const pageState = require('../../utils/page-state');
const { callAdminFunction } = require('../../utils/request');
const { syncTabBar } = require('../../utils/tab-bar');
const scrollBehavior = require('../../utils/scroll-behavior');

function formatQueue(item) {
    const raw = Array.isArray(item.uniqueList) ? item.uniqueList : item.list;
    const count = Number.isInteger(item.listCount) && item.listCount >= 0 ? item.listCount :
        (Array.isArray(raw) ? new Set(raw.map(row => String(row.studentId || '').trim()).filter(Boolean)).size : null);
    return { ...item, listCount: count, countText: count === null ? '待核对' : `${count} 人` };
}

Page({
    behaviors: [scrollBehavior],
    data: { queueList: [], isLoading: true, loadError: false, hasMore: false, processingId: '', resultText: '' },
    onShow() {
        pageState.show(this);
        const app = getApp();
        const role = app.globalData.adminRole || (app.globalData.adminInfo || {}).role || wx.getStorageSync('adminRole');
        if (role !== 'super') { wx.switchTab({ url: '/pages/users/users' }); return; }
        syncTabBar(this, 0);
        if (!this._loaded || Date.now() - this._loaded > 30000) this.fetchQueue();
    },
    onHide() { pageState.hide(this); this._fetching = null; this.setData({ isLoading: false }); },
    onUnload() { pageState.hide(this); this._disposed = true; },
    onPullDownRefresh() { this.fetchQueue().finally(() => wx.stopPullDownRefresh()); },
    onLoadMore() { if (this.data.hasMore) this.fetchQueue(true); },
    onRetry() { this.fetchQueue(); },
    async fetchQueue(append = false) {
        if (this._fetching) return this._fetching;
        const current = pageState.capture(this);
        this.setData({ isLoading: !this.data.queueList.length, loadError: false });
        this._fetching = (async () => {
            try {
                const response = await callAdminFunction({ page: this, name: 'getApproveQueue', data: { offset: append ? this._offset || 0 : 0, limit: 10 } });
                if (!current()) return;
                const res = response.result;
                if (!res || res.code !== 0) throw new Error((res || {}).msg || '加载失败');
                const incoming = (res.data || []).map(formatQueue);
                const merged = append ? this.data.queueList.concat(incoming) : incoming;
                this._offset = res.nextOffset || 0;
                this._loaded = Date.now();
                this.setData({ queueList: [...new Map(merged.map(item => [item._id, item])).values()], hasMore: !!res.hasMore });
            } catch (err) {
                if (current() && !err.stale) this.setData({ loadError: true });
            } finally {
                if (current()) { this._fetching = null; this.setData({ isLoading: false }); }
            }
        })();
        return this._fetching;
    },
    onApprove(e) { this.processQueue(e.currentTarget.dataset.item, true); },
    onReject(e) { this.processQueue(e.currentTarget.dataset.item, false); },
    async processQueue(item, approve) {
        if (!item || this.data.processingId || this.data.isLoading) return;
        if (!item.isEnded) { wx.showToast({ title: '活动尚未结束或信息不完整', icon: 'none' }); return; }
        if (approve && item.listCount === null) { wx.showToast({ title: '请刷新并核对人数', icon: 'none' }); return; }
        this.setData({ processingId: item._id, resultText: '' });
        try {
            const answer = await new Promise((resolve, reject) => wx.showModal({
                title: approve ? '确认审批' : '确认驳回',
                content: approve ? `签到人数（去重）：${item.listCount} 人。已奖励用户将跳过，实际发放以处理结果为准。` : '驳回后本次签到名单作废。',
                confirmColor: approve ? '#07C160' : '#E53E3E', success: resolve, fail: reject
            }));
            if (!answer.confirm || this._disposed) return;
            wx.showLoading({ title: '处理中…', mask: true });
            const response = await callAdminFunction({ page: this, name: 'approveCheckin', data: {
                action: approve ? 'approve_aggregated' : 'reject_aggregated', queueIds: item.queueIds, activityId: item.activityId
            } });
            if (this._disposed) return;
            const res = response.result;
            if (!res || res.code !== 0) throw new Error((res || {}).msg || '处理失败');
            const result = res.results;
            if (result) {
                const failed = result.failed || [];
                const text = `成功 ${result.success.length} 人，已发放跳过 ${(result.skipped || []).length} 人，失败 ${failed.length} 人`;
                this.setData({ resultText: text + (failed.length ? '\n' + failed.slice(0, 30).map(row => `${row.studentId}：${row.reason}`).join('\n') + '\n失败名单保留待审批，可再次处理。' : '') });
            } else wx.showToast({ title: '已驳回', icon: 'success' });
            await this.fetchQueue();
        } catch (err) {
            if (this._disposed) return;
            wx.showModal({ title: '操作未完成', content: err.message || '请刷新后重试', showCancel: false });
        } finally {
            wx.hideLoading();
            if (!this._disposed) this.setData({ processingId: '' });
        }
    }
});
