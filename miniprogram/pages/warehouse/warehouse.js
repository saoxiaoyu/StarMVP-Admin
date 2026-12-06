const pageState = require('../../utils/page-state');
const { callAdminFunction } = require('../../utils/request');
const { syncTabBar } = require('../../utils/tab-bar');
const { compressBadge } = require('../../utils/image-compress');

const modal = options => new Promise(resolve => wx.showModal({ ...options, success: res => resolve(res.confirm), fail: () => resolve(false) }));
const imageInfo = src => new Promise((resolve, reject) => wx.getImageInfo({ src, success: resolve, fail: reject }));

Page({
    data: {
        visibleCount: 0, search: '', rarityFilter: 0, rarityLabels: ['全部稀有度', '普通', '稀有', '史诗'], badgeColumns: [{ id: 'left', items: [] }, { id: 'right', items: [] }], activeCount: 0, archivedCount: 0,
        archiveFilter: 'active', isLoading: false, loadError: '', busyBadgeId: '',
        currentTab: 0,
        rarityOptions: [{ v: 1, label: '普通' }, { v: 2, label: '稀有' }, { v: 3, label: '史诗' }],
        forgeName: '', forgeMotto: '', forgeRarity: null, forgeImgPath: '', forgeImgFileID: '',
        forgeStatus: 'idle', forgeBusy: false, forgePending: false,
        forgeUploadProgress: 0, forgeError: ''
    },

    onLoad() { this._disposed = false; },

    async onShow() {
        pageState.show(this);
        const app = getApp();
        const role = app.globalData.adminRole || (app.globalData.adminInfo && app.globalData.adminInfo.role) || wx.getStorageSync('adminRole');
        if (role !== 'super') {
            wx.switchTab({ url: '/pages/users/users' });
            return;
        }
        syncTabBar(this, 3);
        if (!(app.globalData.adminInfo || {}).email && app.globalData.launchDataReady) await app.globalData.launchDataReady;
        if (this._disposed) return;
        this.restoreForgeDraft();
        const cached = app.globalData.warehouseCache;
        if (cached && !this._badges) { this._badges = cached; this.renderBadges(); }
        this.initWarehouse(false);
    },

    onHide() { pageState.hide(this); },
    onUnload() { pageState.hide(this); this._disposed = true; this._loadVersion = (this._loadVersion || 0) + 1; },

    onSwitchTab(e) {
        const tab = Number(e.currentTarget.dataset.tab);
        if (this.data.currentTab === tab || this.data.forgeBusy) return;
        this.setData({ currentTab: tab });
    },

    onSearchInput(e) { this.setData({ search: e.detail.value }); this.renderBadges(); },
    onRarityChange(e) { this.setData({ rarityFilter: Number(e.detail.value) }); this.renderBadges(); },
    onFilterChange(e) {
        const archiveFilter = e.currentTarget.dataset.filter;
        if (!['active', 'archived'].includes(archiveFilter) || this.data.archiveFilter === archiveFilter) return;
        this.setData({ archiveFilter });
        this.renderBadges();
    },

    renderBadges() {
        const all = this._badges || [];
        const term = this.data.search.trim().toLowerCase();
        const propsList = all.filter(item => !!item.isArchived === (this.data.archiveFilter === 'archived') && (!term || String(item.name || '').toLowerCase().includes(term)) && (!this.data.rarityFilter || item.rarity === this.data.rarityFilter));
        const badgeColumns = [{ id: 'left', items: [] }, { id: 'right', items: [] }];
        const heights = [0, 0];

        propsList.forEach(item => {
            const column = heights[0] <= heights[1] ? 0 : 1;
            badgeColumns[column].items.push(item);
            heights[column] += 340 + Math.ceil(Array.from(item.name || '').length / 8) * 40
                + Math.ceil(Array.from(item.motto || '').length / 10) * 34;
        });
        this.setData({
            visibleCount: propsList.length, badgeColumns,
            activeCount: all.filter(item => !item.isArchived).length,
            archivedCount: all.filter(item => item.isArchived).length
        });
    },

    async initWarehouse(forceRefresh = false) {
        const current = pageState.capture(this);
        const version = this._loadVersion = (this._loadVersion || 0) + 1;
        this.setData({ isLoading: true, loadError: '' });
        try {
            const rows = await getApp().getWarehouseCached(forceRefresh, true);
            if (!current() || version !== this._loadVersion) return;
            this._badges = (rows || []).filter(item => item.source === 'custom' && /^badge_custom_/.test(item.badgeId || ''));
            this.renderBadges();
        } catch (err) {
            if (current() && version === this._loadVersion) this.setData({ loadError: err.message || '徽章加载失败，请重试' });
        } finally {
            if (!this._disposed && version === this._loadVersion) this.setData({ isLoading: false });
        }
    },

    onRetryLoad() { if (!this.data.isLoading) this.initWarehouse(true); },

    async onArchive(e) {
        const { propid } = e.currentTarget.dataset;
        const badge = (this._badges || []).find(item => item.badgeId === propid);
        if (!badge || this._archiveLock) return;
        this._archiveLock = true;
        const isArchived = !badge.isArchived;
        try {
            const confirm = await modal({
                title: isArchived ? '归档徽章' : '解除归档',
                content: isArchived ? `归档“${badge.name}”后，它将从发放列表隐藏；已获得的徽章不受影响。`
                    : `解除归档“${badge.name}”后，它将重新出现在发放列表中。`,
                confirmText: isArchived ? '确认归档' : '解除归档',
                confirmColor: isArchived ? '#c65543' : '#07a553'
            });
            if (!confirm || this._disposed) return;
            this.setData({ busyBadgeId: propid });
            const res = await callAdminFunction({ page: this, name: 'archiveBadge', data: { badgeId: propid, isArchived } });
            if (!res.result || res.result.code !== 0) throw new Error((res.result && res.result.msg) || '操作失败，请重试');
            getApp().invalidateWarehouseCache();

            badge.isArchived = isArchived;
            if (this._disposed) return;
            this.renderBadges();
            await this.initWarehouse(true);
            if (!this._disposed) wx.showToast({ title: isArchived ? '已归档' : '已解除归档', icon: 'success' });
        } catch (err) {
            if (!this._disposed) wx.showToast({ title: err.message || '操作失败，请重试', icon: 'none' });
        } finally {
            this._archiveLock = false;
            if (!this._disposed) this.setData({ busyBadgeId: '' });
        }
    },

    setForgeStatus(forgeStatus, extra = {}) {
        if (this._disposed) return;
        this.setData({ forgeStatus, forgeBusy: ['preparing', 'uploading', 'submitting'].includes(forgeStatus), ...extra });
    },

    async onForgeChooseImage() {
        if (this.data.forgeBusy || this.data.forgePending || this._choosingImage) return;
        this._choosingImage = true;
        try {
            const media = await new Promise((resolve, reject) => wx.chooseMedia({ count: 1, mediaType: ['image'], sourceType: ['album', 'camera'], success: resolve, fail: reject }));
            if (this._disposed || !media.tempFiles || !media.tempFiles[0]) return;
            this.setForgeStatus('preparing', { forgeError: '' });
            const path = media.tempFiles[0].tempFilePath;
            const info = await imageInfo(path);
            const ratio = info.width / info.height;
            if (ratio < 0.9 || ratio > 1.1) {
                await modal({ title: '请选择正方形图片', content: `当前图片为 ${info.width} × ${info.height} 像素，请选择接近 1:1 的图片。`, showCancel: false });
                return;
            }
            if (Math.min(info.width, info.height) < 250) {
                const keep = await modal({ title: '图片清晰度偏低', content: `当前为 ${info.width} × ${info.height} 像素，建议至少 250 × 250 像素。是否继续使用？`, confirmText: '继续使用', cancelText: '重新选择' });
                if (!keep) return;
            }
            let nextPath = path;
            try { nextPath = (await compressBadge(path)).path; } catch (err) { console.warn('Badge compression unavailable:', err); }
            if (!this._disposed) this.setData({ forgeImgPath: nextPath, forgeImgFileID: '', forgeError: '' });
            this._forgeDraft = null;
        } catch (err) {
            if (!this._disposed && !/cancel/i.test(err.errMsg || '')) wx.showToast({ title: '图片读取失败，请重新选择', icon: 'none' });
        } finally {
            this._choosingImage = false;
            if (!this._disposed) this.setForgeStatus('idle');
        }
    },

    onForgeNameInput(e) {
        if (!this.data.forgeBusy && !this.data.forgePending) { this._forgeDraft = null; this.setData({ forgeName: e.detail.value.slice(0, 10) }); }
    },
    onForgeMottoInput(e) {
        if (!this.data.forgeBusy && !this.data.forgePending) { this._forgeDraft = null; this.setData({ forgeMotto: e.detail.value.slice(0, 30) }); }
    },
    onForgeSelectRarity(e) {
        if (this.data.forgeBusy || this.data.forgePending) return;
        const forgeRarity = Number(e.currentTarget.dataset.rarity);
        if ([1, 2, 3].includes(forgeRarity)) { this._forgeDraft = null; this.setData({ forgeRarity }); }
    },

    forgeStorageKey() {
        const app = getApp();
        const info = app.globalData.adminInfo || wx.getStorageSync('adminInfo') || {};
        const owner = info.email || app.globalData.adminToken || wx.getStorageSync('adminToken');
        return owner ? `warehouseForgePending:${owner}` : '';
    },

    restoreForgeDraft() {
        const key = this.forgeStorageKey();
        if (!key || this._restoredForgeKey === key || this.data.forgeBusy) return;
        if (this._restoredForgeKey && this._restoredForgeKey !== key) this.resetForgeForm();
        this._restoredForgeKey = key;
        const saved = wx.getStorageSync(key);
        if (!saved || !/^badge_custom_/.test(saved.badgeId || '') || !/^cloud:\/\//.test(saved.imgUrl || '')) return;
        this._forgeDraft = saved;
        this._forgeDraftKey = key;
        this.setForgeStatus('error', {
            currentTab: 1, forgeName: saved.name, forgeMotto: saved.motto, forgeRarity: saved.rarity,
            forgeImgPath: saved.imgUrl, forgeImgFileID: saved.imgUrl, forgePending: true,
            forgeError: '上次提交结果待确认，请点击重试。'
        });
    },

    async onForgeSubmit() {
        if (this._forgeLock || this.data.forgeBusy) return;
        const { forgeName, forgeMotto, forgeRarity, forgeImgPath } = this.data;
        const error = !forgeName.trim() ? '请填写徽章名称' : !forgeImgPath ? '请选择徽章图片'
            : ![1, 2, 3].includes(forgeRarity) ? '请选择稀有度' : !forgeMotto.trim() ? '请填写徽章格言' : '';
        if (error) { wx.showToast({ title: error, icon: 'none' }); return; }
        this._forgeLock = true;
        const draft = this._forgeDraft || {
            badgeId: `badge_custom_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
            name: forgeName.trim(), motto: forgeMotto.trim(), rarity: forgeRarity, imgUrl: ''
        };
        this._forgeDraft = draft;
        this._forgeDraftKey = this._forgeDraftKey || this.forgeStorageKey();
        try {
            if (!draft.imgUrl) {
                this.setForgeStatus('uploading', { forgeUploadProgress: 0, forgeError: '' });

                const info = await imageInfo(forgeImgPath);
                const types = { jpeg: 'jpg', jpg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', bmp: 'bmp' };
                const ext = types[String(info.type || '').toLowerCase()];
                if (!ext) throw new Error('图片格式暂不支持，请换用 PNG 或 JPG 图片');
                const upload = await new Promise((resolve, reject) => {
                    const task = wx.cloud.uploadFile({
                        cloudPath: `badges/custom/${draft.badgeId}.${ext}`, filePath: forgeImgPath,
                        success: resolve, fail: reject
                    });
                    if (task && task.onProgressUpdate) task.onProgressUpdate(({ progress }) => {
                        if (!this._disposed && (progress >= 100 || progress - this.data.forgeUploadProgress >= 5)) this.setData({ forgeUploadProgress: progress });
                    });
                });
                if (!upload.fileID || !upload.fileID.startsWith('cloud://')) throw new Error('图片上传失败，请重试');
                draft.imgUrl = upload.fileID;
            }

            if (!this._forgeDraftKey) throw new Error('请重新登录后提交');
            wx.setStorageSync(this._forgeDraftKey, draft);
            this.setForgeStatus('submitting', { forgeImgFileID: draft.imgUrl, forgePending: true, forgeError: '' });
            const res = await callAdminFunction({ page: this, name: 'createBadge', data: draft });
            if (!res.result || res.result.code !== 0) {
                if (res.result && [-400, -2].includes(res.result.code)) {

                    wx.removeStorageSync(this._forgeDraftKey);
                    this._forgeDraft = null;
                    this._forgeDraftKey = '';
                    if (!this._disposed) this.setData({ forgePending: false });
                }
                throw new Error((res.result && res.result.msg) || '提交结果待确认，请重试');
            }
            wx.removeStorageSync(this._forgeDraftKey);
            getApp().invalidateWarehouseCache();
            if (this._disposed) return;
            this.resetForgeForm();
            this.setData({ currentTab: 0, archiveFilter: 'active' });
            this.renderBadges();
            await this.initWarehouse(true);
            if (!this._disposed) wx.showToast({ title: '徽章锻造成功', icon: 'success' });
        } catch (err) {
            if (!this._disposed) this.setForgeStatus('error', {
                forgeError: this.data.forgePending ? '提交结果待确认，点击重试会继续同一次锻造。' : (err.message || '图片上传失败，请重试')
            });
        } finally {
            this._forgeLock = false;
        }
    },

    resetForgeForm() {
        this._forgeDraft = null;
        this._forgeDraftKey = '';
        this.setForgeStatus('idle', {
            forgeName: '', forgeMotto: '', forgeRarity: null, forgeImgPath: '', forgeImgFileID: '',
            forgeUploadProgress: 0, forgeError: '', forgePending: false
        });
    },

    onForgeReset() {
        if (this.data.forgeBusy || this.data.forgePending) return;
        this.resetForgeForm();
    }
});
