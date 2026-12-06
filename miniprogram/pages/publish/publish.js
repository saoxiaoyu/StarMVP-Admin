const pageState = require('../../utils/page-state');

const { callAdminFunction } = require('../../utils/request');
const { compressPoster } = require('../../utils/image-compress');
const { syncTabBar } = require('../../utils/tab-bar');

const EMPTY_FORM = {
    title: '',
    description: '',
    location: '',
    startDate: '',
    endDate: '',
    stars: '',
    rewardBadgeId: '',
    rewardBadgeName: '',
    posterPath: '',
    imgUrl: '',
    activityType: '活动',
    activityTypeColor: '#5B6AF5',
};

const TYPE_COLOR_OPTIONS = [
    { name: '靛蓝', value: '#5B6AF5' },
    { name: '翠绿', value: '#07C160' },
    { name: '琥珀', value: '#F5A623' },
    { name: '玫红', value: '#E5396D' },
    { name: '紫罗兰', value: '#8B5CF6' },
    { name: '青色', value: '#06B6D4' },
];

Page({
    data: {

        activeTab: 'publish',

        ...EMPTY_FORM,
        typeColorOptions: TYPE_COLOR_OPTIONS,
        uploadProgress: 0,
        isUploading: false,
        isSubmitting: false,

        availableBadges: [],
        badgesLoading: false,
        badgeLoadError: '',
        badgeSelectionInvalid: false,
        selectedBadgeIndex: -1,

        isEditing: false,
        editActivityId: '',
        oldImgUrl: '',

        activitiesList: [],
        isLoadingList: false,
        listOffset: 0,
        hasMore: true,
    },

    onLoad() {
        const now = new Date();
        const future = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
        this.setData({
            startDate: now.toISOString().substring(0, 10),
            endDate: future.toISOString().substring(0, 10)
        });

    },

    async onShow() {
        pageState.show(this);
        const app = getApp();
        const role = (app && app.globalData && app.globalData.adminRole) || (app && app.globalData && app.globalData.adminInfo && app.globalData.adminInfo.role) || wx.getStorageSync('adminRole');
        if (role !== 'super') {
            wx.switchTab({ url: '/pages/users/users' });
            return;
        }
        syncTabBar(this, 2);

        this.fetchAvailableBadges();

        if (this.data.activeTab === 'manage' && (!this._listLoaded || Date.now() - this._listLoaded > 30000)) {
            this.fetchActivities(true);
        }
    },

    onHide() {
        pageState.hide(this);
        this._listFlight = null;
        this._badgeRequest = null;
        this.setData({ isLoadingList: false, badgesLoading: false });
    },
    onUnload() { pageState.hide(this); this._disposed = true; },

    async fetchAvailableBadges(force = false) {
        const current = pageState.capture(this);
        if (this._badgeRequest) return this._badgeRequest;
        this.setData({ badgesLoading: true, badgeLoadError: '' });
        const flight = (async () => {
            try {
                const data = await getApp().getWarehouseCached(force === true);
                if (!current()) return false;
                const availableBadges = (data || []).filter(b => b.source === 'custom' && !b.isArchived && String(b.badgeId || '').startsWith('badge_custom_'));
                const selectedBadgeIndex = availableBadges.findIndex(b => b.badgeId === this.data.rewardBadgeId);
                this.setData({ availableBadges, selectedBadgeIndex,
                    rewardBadgeName: selectedBadgeIndex >= 0 ? availableBadges[selectedBadgeIndex].name : (this.data.rewardBadgeId ? '原徽章已不可发放' : ''),
                    badgeSelectionInvalid: !!this.data.rewardBadgeId && selectedBadgeIndex < 0 });
                return true;
            } catch (err) {
                if (current()) this.setData({ badgeLoadError: '徽章列表加载失败，请刷新后重试' });
                return false;
            } finally {
                if (this._badgeRequest === flight) this._badgeRequest = null;
                if (current()) this.setData({ badgesLoading: false });
            }
        })();
        this._badgeRequest = flight;
        return flight;
    },

    clearBadge() {
        if (this.data.isSubmitting || this.data.isUploading) return;
        this.setData({ rewardBadgeId: '', rewardBadgeName: '', selectedBadgeIndex: -1, badgeSelectionInvalid: false });
    },

    switchTab(e) {
        const tab = e.currentTarget.dataset.tab;
        if (tab === this.data.activeTab) return;
        this.setData({ activeTab: tab });
        if (tab === 'manage' && (!this._listLoaded || Date.now() - this._listLoaded > 30000)) this.fetchActivities(true);
    },

    async fetchActivities(reset = false) {
        if (this._listFlight) return;
        const current = pageState.capture(this);
        this._listFlight = true;
        const offset = reset ? 0 : this.data.listOffset;
        this.setData({ isLoadingList: true });
        try {
            const res = await callAdminFunction({ page: this,
                name: 'manageActivities',
                data: {
                    action: 'getActivities',
                    offset,
                    limit: 20,
                }
            });
            if (!current()) return;
            if (res.result && res.result.code === 0) {
                this._listLoaded = Date.now();
                const fetchedData = Array.isArray(res.result.data) ? res.result.data : [];
                const currentList = Array.isArray(this.data.activitiesList) ? this.data.activitiesList : [];
                const newList = reset
                    ? fetchedData
                    : [...currentList, ...fetchedData];
                this.setData({
                    activitiesList: newList,
                    listOffset: offset + fetchedData.length,
                    hasMore: fetchedData.length === 20,
                });
            }
        } catch (e) {
            if (current() && !e.stale) wx.showToast({ title: '加载活动失败', icon: 'error' });
            console.error(e);
        } finally {
            if (current()) { this._listFlight = null; this.setData({ isLoadingList: false }); }
        }
    },

    onRefreshActivities() { this.fetchActivities(true); },

    onReachBottom() {
        if (this.data.activeTab === 'manage' && this.data.hasMore) {
            this.fetchActivities(false);
        }
    },

    onInputTitle(e) { this.setData({ title: e.detail.value }) },
    onInputDesc(e) { this.setData({ description: e.detail.value }) },
    onInputLocation(e) { this.setData({ location: e.detail.value }) },
    onInputStars(e) { this.setData({ stars: parseInt(e.detail.value) || '' }) },
    onDateStartChange(e) { this.setData({ startDate: e.detail.value }) },
    onDateEndChange(e) { this.setData({ endDate: e.detail.value }) },

    onInputType(e) {
        this.setData({ activityType: e.detail.value });
    },

    onTypeColorChange(e) {
        const color = e.currentTarget.dataset.color;
        this.setData({ activityTypeColor: color });
    },

    onBadgeChange(e) {
        if (this.data.isSubmitting || this.data.isUploading || this.data.badgesLoading || this.data.badgeLoadError) return;
        const idx = Number(e.detail.value);
        const badge = this.data.availableBadges[idx];
        this.setData({
            selectedBadgeIndex: idx,
            rewardBadgeId: badge ? badge.badgeId : '',
            rewardBadgeName: badge ? badge.name : '',
            badgeSelectionInvalid: false
        });
    },

    async choosePoster() {
        try {
            const media = await new Promise((resolve, reject) => {
                wx.chooseMedia({
                    count: 1,
                    mediaType: ['image'],
                    sourceType: ['album', 'camera'],
                    success: resolve,
                    fail: reject,
                });
            });

            const originalPath = media.tempFiles[0].tempFilePath;
            this.setData({ isUploading: true, uploadProgress: 0 });

            try {
                const result = await compressPoster(originalPath, (progress) => {
                    this.setData({ uploadProgress: progress });
                });

                this.setData({
                    posterPath: result.path,
                    imgUrl: ''
                });
            } catch (e) {
                console.warn('压缩失败，使用原图', e);
                this.setData({
                    posterPath: originalPath,
                    imgUrl: ''
                });
            } finally {
                this.setData({ isUploading: false, uploadProgress: 0 });
            }
        } catch (err) {
            console.log('取消或选择图片出错', err);
        }
    },

    async uploadPoster() {
        const { posterPath } = this.data;
        if (!posterPath) return null;

        this.setData({ isUploading: true, uploadProgress: 0 });
        const cloudPath = `activities/ext_${Date.now()}_${Math.floor(Math.random() * 1000)}.jpg`;

        return new Promise((resolve, reject) => {
            const uploadTask = wx.cloud.uploadFile({
                cloudPath,
                filePath: posterPath,
                success: res => {
                    this.setData({ isUploading: false, uploadProgress: 100 });
                    resolve(res.fileID);
                },
                fail: err => {
                    this.setData({ isUploading: false });
                    reject(err);
                }
            });

            uploadTask.onProgressUpdate(({ progress }) => {

                if (progress >= 100 || progress - (this.data.uploadProgress || 0) >= 5) {
                    this.setData({ uploadProgress: progress });
                }
            });
        });
    },

    resetForm() {
        const now = new Date();
        const future = new Date(now.getTime() + 7 * 24 * 3600 * 1000);

        this.setData({
            ...EMPTY_FORM,
            startDate: now.toISOString().substring(0, 10),
            endDate: future.toISOString().substring(0, 10),
            uploadProgress: 0,
            isUploading: false,
            isSubmitting: false,
            isEditing: false,
            editActivityId: '',
            oldImgUrl: '',
            selectedBadgeIndex: -1,
            badgeSelectionInvalid: false
        });
    },

    formatSize(bytes) {
        if (!bytes) return '未知';
        if (bytes < 1024) return bytes + ' B';
        if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
        return (bytes / 1024 / 1024).toFixed(2) + ' MB';
    },

    async submitActivity() {
        let { title, description, location, startDate, endDate, stars, imgUrl, posterPath,
            rewardBadgeId, isSubmitting, isUploading, isEditing, editActivityId, oldImgUrl } = this.data;

        if (isSubmitting || isUploading) return;
        if (!title || !location || !startDate || !endDate || (!imgUrl && !posterPath)) {
            return wx.showToast({ title: '请填写全部必填信息和海报', icon: 'none' });
        }

        if (new Date(startDate) > new Date(endDate)) {
            return wx.showToast({ title: '开始时间不能晚于结束时间', icon: 'none' });
        }

        this.setData({ isSubmitting: true });
        wx.showLoading({ title: isEditing ? '更新中...' : '发布中...' });

        try {
            if (rewardBadgeId) {
                if (!await this.fetchAvailableBadges(true)) throw new Error('无法确认徽章状态，请刷新徽章列表后重试');
                if (this.data.badgeSelectionInvalid) throw new Error('原徽章已不可发放，请移除或重新选择未归档的自定义徽章');
            }
            if (this._disposed) return;
            let finalImgUrl = imgUrl;
            if (!finalImgUrl && posterPath) {
                finalImgUrl = await this.uploadPoster();
                this.setData({ imgUrl: finalImgUrl });
            }

            let res;
            if (isEditing) {

                res = await callAdminFunction({ page: this,
                    name: 'manageActivities',
                    data: {
                        action: 'updateActivity',
                        activityId: editActivityId,
                        title, description, location, startDate, endDate, stars: parseInt(stars, 10) || 0,
                        imgUrl: finalImgUrl || undefined,
                        oldImgUrl,
                        rewardBadgeId: rewardBadgeId || null,
                        activityType: this.data.activityType || '活动',
                        activityTypeColor: this.data.activityTypeColor || '#5B6AF5',
                    }
                });
                if (res.result && res.result.code === 0) {
                    wx.showToast({ title: '更新成功', icon: 'success' });
                } else {
                    throw new Error((res.result && res.result.msg) || '更新失败');
                }
            } else {

                res = await callAdminFunction({ page: this,
                    name: 'publishActivity',
                    data: {
                        title, description, location, startDate, endDate, stars: parseInt(stars, 10) || 0,
                        imgUrl: finalImgUrl || '',
                        rewardBadgeId: rewardBadgeId || null,
                        activityType: this.data.activityType || '活动',
                        activityTypeColor: this.data.activityTypeColor || '#5B6AF5',
                    }
                });
                if (res.result && res.result.code === 0) {
                    wx.showToast({ title: '发布成功', icon: 'success' });
                } else {
                    throw new Error((res.result && res.result.msg) || '发布失败');
                }
            }

            this.resetForm();
            this._listLoaded = 0;
            this.setData({ activeTab: 'manage' });
            this.fetchActivities(true);

        } catch (e) {
            wx.showModal({ title: '操作失败', content: e.message || '网络异常', showCancel: false });
            console.error('Submit Error:', e);
        } finally {
            this.setData({ isSubmitting: false });
            wx.hideLoading();
        }
    },

    async editActivity(e) {
        const activity = e.currentTarget.dataset.activity;

        let posterPath = '';
        wx.showLoading({ title: '加载中' });
        if (activity.imgUrl && activity.imgUrl.startsWith('cloud://')) {
            try {
                const r = await wx.cloud.getTempFileURL({ fileList: [activity.imgUrl] });
                posterPath = (r.fileList && r.fileList[0] && r.fileList[0].tempFileURL) || '';
            } catch (_) { }
        } else {
            posterPath = activity.imgUrl || '';
        }
        wx.hideLoading();

        await this.fetchAvailableBadges();
        if (this._disposed) return;

        let matchedIdx = -1;
        let badgeName = '';
        if (activity.badgeId) {
            matchedIdx = this.data.availableBadges.findIndex(b => b.badgeId === activity.badgeId);
            if (matchedIdx !== -1) {
                badgeName = this.data.availableBadges[matchedIdx].name;
            } else {
                badgeName = '原徽章已不可发放';
            }
        }

        this.setData({
            isEditing: true,
            editActivityId: activity._id,
            oldImgUrl: activity.imgUrl || '',
            title: activity.title || '',
            description: activity.description || '',
            location: activity.location || '',
            startDate: activity.startDate || '',
            endDate: activity.endDate || '',
            stars: activity.stars || '',
            rewardBadgeId: activity.badgeId || '',
            rewardBadgeName: badgeName,
            selectedBadgeIndex: matchedIdx,
            badgeSelectionInvalid: !!activity.badgeId && matchedIdx < 0,
            posterPath,
            imgUrl: activity.imgUrl || '',
            activityType: activity.activityType || '活动',
            activityTypeColor: activity.activityTypeColor || '#5B6AF5',
            activeTab: 'publish',
            isSubmitting: false,
            isUploading: false,
        });

        wx.pageScrollTo({ scrollTop: 0, duration: 300 });
    },

    cancelEdit() {
        this.resetForm();
    },

    deleteActivity(e) {
        const { id, title } = e.currentTarget.dataset;
        wx.showModal({
            title: '⚠️ 确认删除',
            content: `删除活动「${title}」后不可恢复，关联的封面图也将一并删除。`,
            confirmColor: '#e53e3e',
            confirmText: '确认删除',
            success: async ({ confirm }) => {
                if (!confirm) return;
                wx.showLoading({ title: '删除中...' });
                try {
                    const res = await callAdminFunction({ page: this,
                        name: 'manageActivities',
                        data: {
                            action: 'deleteActivity',
                            activityId: id,
                        }
                    });
                    if (res.result && res.result.code === 0) {
                        wx.showToast({ title: '已删除', icon: 'success' });

                        this.setData({
                            activitiesList: this.data.activitiesList.filter(a => a._id !== id),
                            listOffset: Math.max(0, this.data.listOffset - 1)
                        });
                    } else {
                        throw new Error((res.result && res.result.msg) || '删除失败');
                    }
                } catch (err) {
                    wx.showToast({ title: err.message || '删除失败', icon: 'error' });
                } finally {
                    wx.hideLoading();
                }
            }
        });
    }
});
