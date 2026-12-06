const pageState = require('../../utils/page-state');

const { syncTabBar } = require('../../utils/tab-bar');
const { callAdminFunction } = require('../../utils/request');
const scrollBehavior = require('../../utils/scroll-behavior');

Page({
    onHide() { pageState.hide(this); this._searchFlight = null; this.setData({ isLoading: false }); },
    onUnload() { pageState.hide(this); this._disposed = true; },
    behaviors: [scrollBehavior],
    data: {
        statusBarHeight: 44,
        role: 'super',
        activeTab: 'manage',

        filterType: 'studentId',
        filterValue: '',
        users: [],
        isLoading: false,
        hasSearched: false, hasMore: false, searchError: '',

        redeemStudentId: '',
        redeemPoints: '',

        showIssueModal: false,
        issueTargetUser: null,
        issueType: 'stars',
        issueValue: '',
        issueBadgeName: '',
        issueReason: '',
        warehouseBadges: [],
        hasLoadedWarehouse: false,
        isIssuing: false
    },

    onLoad() {
        let statusBarHeight = 44;
        try {
            const windowInfo = wx.getWindowInfo();
            statusBarHeight = windowInfo.statusBarHeight || 44;
        } catch (_) { }

        const app = getApp();
        const role = (app && app.globalData && app.globalData.adminRole) || (app && app.globalData && app.globalData.adminInfo && app.globalData.adminInfo.role) || wx.getStorageSync('adminRole') || 'super';

        this.setData({
            statusBarHeight,
            role,
            activeTab: role === 'super' ? 'manage' : 'scan'
        });
    },

    onShow() {
        pageState.show(this);

        if (this.data.hasSearched && this._query && (!this._loaded || Date.now() - this._loaded > 30000)) this.searchUsers(false, true);
        syncTabBar(this, 1);
    },

    switchTab(e) {
        const tab = e.currentTarget.dataset.tab;
        if (tab === this.data.activeTab) return;
        this.setData({ activeTab: tab });
    },

    goExcelAssign() {
        wx.navigateTo({ url: '/subpkg/rewards/assign/assign?targetType=excel' });
    },

    changeFilter(e) {
        this._searchVersion = (this._searchVersion || 0) + 1;
        this._searchFlight = null; this._query = null;
        const type = e.currentTarget.dataset.type;
        this.setData({
            filterType: type,
            filterValue: '',
            users: [],
            hasSearched: false, hasMore: false, isLoading: false, searchError: ''
        });
    },

    onInputFilter(e) {
        this.setData({ filterValue: e.detail.value });
    },

    onLoadMore() { if (this.data.hasMore) this.searchUsers(true); },
    async searchUsers(append = false, refresh = false) {
        append = append === true;
        if (this._searchFlight) return this._searchFlight;
        const query = (append || refresh) && this._query ? this._query : { filterType: this.data.filterType, filterValue: this.data.filterValue.trim() };
        if (!query.filterValue) { wx.showToast({ title: '请输入检索条件', icon: 'none' }); return; }
        const current = pageState.capture(this), version = this._searchVersion || 0;
        this.setData({ isLoading: true, searchError: '' });
        const flight = (async () => {
            try {
                const offset = append ? this._offset || 0 : 0;
                const res = await callAdminFunction({ page: this, name: 'manageUsers', data: { action: 'getUsers', ...query, offset, limit: 50 } });
                if (!current() || version !== (this._searchVersion || 0)) return;
                if (!res.result || res.result.code !== 0) throw new Error((res.result || {}).msg || '检索失败');
                const incoming = res.result.data || [];
                this._query = query; this._offset = offset + incoming.length; this._loaded = Date.now();
                const rows = append ? this.data.users.concat(incoming) : incoming;
                this.setData({ users: [...new Map(rows.map(x => [x._id, x])).values()], hasMore: !!res.result.hasMore, hasSearched: true });
            } catch (err) { if (current() && !err.stale && version === (this._searchVersion || 0)) this.setData({ searchError: err.message || '检索失败，请重试' }); }
            finally { if (this._searchFlight === flight) this._searchFlight = null; if (current() && version === (this._searchVersion || 0)) this.setData({ isLoading: false }); }
        })(); this._searchFlight = flight; return flight;
    },

    deleteSingle(e) {
        const { id, studentid } = e.currentTarget.dataset;
        wx.showModal({
            title: '确认删除',
            content: `确定要删除用户(学号:${studentid || '未绑定'})吗？此操作不可恢复。`,
            confirmColor: '#FF6B6B',
            success: async (res) => {
                if (res.confirm) {
                    this.doDeleteUsers([id]);
                }
            }
        });
    },

    batchDelete() {
        const { users, filterType, filterValue } = this.data;
        if (!users || users.length === 0) return;

        const confirmMsg = '确定删除当前已加载的 ' + users.length + ' 名用户吗？未加载的匹配用户不会删除。';

        wx.showModal({
            title: '危险操作确认',
            content: confirmMsg + ' 操作将不可恢复！',
            confirmColor: '#FF6B6B',
            success: async (res) => {
                if (res.confirm) {
                    const userIds = users.map(u => u._id);
                    this.doDeleteUsers(userIds);
                }
            }
        });
    },

    async doDeleteUsers(userIds) {
        if (this._deleting) return;
        this._deleting = true;
        wx.showLoading({ title: '删除中...', mask: true });
        try {
            const res = await callAdminFunction({ page: this,
                name: 'manageUsers',
                data: { action: 'deleteUsers', userIds }
            });

            if (res.result && res.result.code === 0) {
                wx.showToast({ title: '删除成功', icon: 'success' });
                this.searchUsers();
            } else {
                throw new Error((res.result && res.result.msg) || '删除失败');
            }
        } catch (error) {
            wx.showToast({ title: error.message || '删除异常', icon: 'none' });
        } finally {
            this._deleting = false;
            wx.hideLoading();
        }
    },

    openIssueModal(e) {
        const user = e.currentTarget.dataset.item;
        this.setData({
            showIssueModal: true,
            issueTargetUser: user,
            issueType: 'stars',
            issueValue: '',
            issueBadgeName: '',
            issueReason: ''
        });
    },

    closeIssueModal() {
        this.setData({ showIssueModal: false, issueTargetUser: null });
    },

    noop() { },

    async onIssueTypeChange(e) {
        const type = e.currentTarget.dataset.type;
        if (this.data.issueType === type) return;

        this.setData({ issueType: type, issueValue: '', issueBadgeName: '' });

        if (type === 'badges' && !this.data.hasLoadedWarehouse) {
            this.fetchWarehouseBadges();
        }
    },

    async fetchWarehouseBadges() {
        const current = pageState.capture(this);
        try {
            const app = getApp();
            const data = await app.getWarehouseCached();
            if (!current()) return;
            this.setData({
                warehouseBadges: data || [],
                hasLoadedWarehouse: true
            });
        } catch (err) {
            console.error('fetchWarehouse', err);
            wx.showToast({ title: '加载徽章大盘失败', icon: 'none' });
        }
    },

    onIssueValueInput(e) {
        this.setData({ issueValue: e.detail.value });
    },

    onIssueBadgeChange(e) {
        const idx = e.detail.value;
        const badge = this.data.warehouseBadges[idx];
        if (badge) {
            this.setData({ issueValue: badge.badgeId, issueBadgeName: badge.name });
        }
    },

    onIssueReasonInput(e) {
        this.setData({ issueReason: e.detail.value });
    },

    async submitIssue() {
        if (this.data.isIssuing) return;

        const { issueTargetUser, issueType, issueValue, issueReason, warehouseBadges } = this.data;

        if (!issueTargetUser) return;
        if (!issueValue) {
            return wx.showToast({ title: issueType === 'stars' ? '请输入星辰数量' : '请选择徽章', icon: 'none' });
        }
        if (!issueReason.trim()) {
            return wx.showToast({ title: '请填写发放原因', icon: 'none' });
        }

        this.setData({ isIssuing: true });
        wx.showLoading({ title: '发放中...', mask: true });

        try {

            const finalValue = issueType === 'stars' ? parseInt(issueValue, 10) : issueValue;

            const res = await callAdminFunction({ page: this,
                name: 'assignReward',
                data: {
                    targetType: 'studentId',
                    targetValue: issueTargetUser.studentId,
                    awardType: issueType,
                    awardValue: finalValue,
                    reason: issueReason.trim()
                }
            });

            if (res.result && res.result.code === 0) {
                wx.showToast({ title: '发放成功', icon: 'success' });

                if (issueType === 'stars') {
                    const updatedUsers = this.data.users.map(u => {
                        if (u._id === issueTargetUser._id) {
                            return { ...u, stars: (u.stars || 0) + finalValue };
                        }
                        return u;
                    });
                    this.setData({ users: updatedUsers });
                }

                this.closeIssueModal();
            } else {
                wx.showModal({ title: '发放异常', content: (res.result && res.result.msg) || '操作失败', showCancel: false });
            }
        } catch (error) {
            console.error(error);
            wx.showModal({ title: '网络异常', content: error.message || '调用失败', showCancel: false });
        } finally {
            this.setData({ isIssuing: false });
            wx.hideLoading();
        }
    },

    scanCode() {
        wx.scanCode({
            success: async (res) => {
                const result = res.result;
                if (!result) return;
                wx.showLoading({ title: '解析星码...', mask: true });

                try {
                    const cryptoRes = await wx.cloud.callFunction({
                        name: 'cryptoStarCode',
                        data: {
                            action: 'decrypt',
                            payload: result
                        }
                    });

                    const funcRes = cryptoRes.result;
                    if (!funcRes || funcRes.code !== 0) {
                        wx.hideLoading();
                        wx.showToast({ title: (funcRes && funcRes.msg) || '无效星码', icon: 'none' });
                        return;
                    }

                    const { studentId, timestamp } = funcRes.data;

                    if (!/^\d{10}$/.test(studentId)) {
                        wx.hideLoading();
                        wx.showToast({ title: '学号格式无效', icon: 'none' });
                        return;
                    }

                    const getBeijingDateStr = (ts) => new Date(ts + 8 * 3600 * 1000).toISOString().split('T')[0];
                    const todayDateStr = getBeijingDateStr(Date.now());
                    const starDateStr = getBeijingDateStr(timestamp);

                    if (todayDateStr !== starDateStr) {
                        wx.hideLoading();
                        wx.showToast({ title: '星码已过期，请让对方重新生成', icon: 'none', duration: 3000 });
                        return;
                    }

                    wx.hideLoading();
                    this.setData({ redeemStudentId: studentId });
                    wx.showToast({ title: '已录入', icon: 'success' });
                } catch (err) {
                    wx.hideLoading();
                    wx.showToast({ title: '解析异常', icon: 'none' });
                    console.error('scanCode error:', err);
                }
            },
            fail: () => {
                wx.showToast({ title: '扫描取消或失败', icon: 'none' });
            }
        });
    },

    onInputPoints(e) {
        this.setData({ redeemPoints: e.detail.value });
    },

    async submitRedeem() {
        const { redeemStudentId, redeemPoints } = this.data;
        if (!redeemStudentId || !redeemPoints) return;

        wx.showModal({
            title: '确认扣除',
            content: `确定要把学号 ${redeemStudentId} 扣减 ${redeemPoints} 个星辰用来兑换周边吗？`,
            confirmColor: '#FF6B6B',
            success: async (res) => {
                if (res.confirm) {
                    wx.showLoading({ title: '核销中...', mask: true });
                    try {
                        const reduceVal = parseInt(redeemPoints, 10);
                        const result = await callAdminFunction({ page: this,
                            name: 'scanRedeem',
                            data: {
                                studentId: redeemStudentId,
                                reduceStars: reduceVal,
                                reason: '线下周边兑换扣除'
                            }
                        });

                        if (result.result && result.result.code === 0) {
                            wx.showToast({ title: '核销扣减成功', icon: 'success' });
                            this.setData({ redeemStudentId: '', redeemPoints: '' });

                            const updatedUsers = this.data.users.map(u => {
                                if (u.studentId === redeemStudentId) {
                                    const cStars = Math.max(0, (u.currentStars || 0) - reduceVal);
                                    const sStars = Math.max(0, (u.stars || 0) - reduceVal);
                                    return { ...u, currentStars: cStars, stars: sStars };
                                }
                                return u;
                            });
                            this.setData({ users: updatedUsers });
                        } else {
                            wx.showModal({ title: '核销失败', content: (result.result && result.result.msg) || '扣减异常', showCancel: false });
                        }
                    } catch (err) {
                        console.error('submitRedeem error:', err);
                        wx.showModal({ title: '网络异常', content: err.message || '调用失败', showCancel: false });
                    } finally {
                        wx.hideLoading();
                    }
                }
            }
        });
    },

});
