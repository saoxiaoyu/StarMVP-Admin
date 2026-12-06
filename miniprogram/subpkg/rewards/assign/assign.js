const pageState = require('../../../utils/page-state');
const { callAdminFunction } = require('../../../utils/request');
const modal = options => new Promise((resolve, reject) => wx.showModal({ ...options, success: resolve, fail: reject }));

Page({
    data: {
        targetType: 'excel', targetValue: '', awardType: 'stars', awardValue: '', reason: '',
        isSubmitting: false, excelParsing: false, excelFile: null, assignResult: null,
        sheetNames: [], sheetIndex: 0, columns: [], columnIndex: -1, columnLabel: '请选择学号列',
        preview: null, importError: '', allowInvalid: false, batchPending: false, progressText: '',
        availableBadges: [], selectedBadge: null, badgesLoading: false, badgeLoadError: '',
        badgeUnavailable: false, badgePickerOpen: false
    },
    async onLoad(options = {}) {
        const app = getApp();
        if (!(app.globalData.adminInfo || {}).email && app.globalData.launchDataReady) await app.globalData.launchDataReady;
        if (this._disposed) return;
        const info = app.globalData.adminInfo || wx.getStorageSync('adminInfo') || {};
        this._owner = info.email || '';
        this._storageKey = 'pendingRewardBatch:' + this._owner;
        this._token = app.globalData.adminToken;
        this.setData({ targetType: 'excel',
            awardType: options.awardType === 'badges' ? 'badges' : 'stars', awardValue: options.awardValue || '' });
        const pending = this._owner ? wx.getStorageSync(this._storageKey) : null;
        if (pending && pending.version === 2) {
            this._pending = pending;
            const info = pending.display || pending.payload;
            this.setData({ batchPending: true, excelFile: { name: pending.fileName, sizeText: '待继续处理' },
                awardType: info.awardType, awardValue: String(info.awardValue), reason: info.reason,
                progressText: '批次已保存，点击继续处理查询进度。' });
        } else if (pending && pending.payload && Array.isArray(pending.payload.studentIds)) {
            this._pending = pending;
            this._studentIds = pending.payload.studentIds;
            this.setData({ targetType: 'excel', batchPending: true, excelFile: { name: pending.fileName, sizeText: '上次提交待确认' },
                awardType: pending.payload.awardType, awardValue: String(pending.payload.awardValue), reason: pending.payload.reason,
                preview: { validCount: this._studentIds.length, duplicateCount: 0, errorCount: 0, preview: this._studentIds.slice(0, 20) },
                progressText: '上次操作尚未确认完成，点击继续处理可安全恢复。' });
        }
        this._pageReady = true;
        if (this._visible && this.data.awardType === 'badges') this._refreshBadges();
    },
    onShow() {
        pageState.show(this);
        if (this._batchStatus) this._showBatch(this._batchStatus);
        if (this._pageReady && !this._pending && this._batchStatus && ['complete','closed'].includes(this._batchStatus.state)) this.setData({ batchPending: false, excelFile: null, preview: null, sheetNames: [], columns: [] });
        if (this._pageReady && this.data.awardType === 'badges') this._refreshBadges();
    },
    onHide() { pageState.hide(this); this.setData({ badgePickerOpen: false }); },
    onUnload() { pageState.hide(this); this._disposed = true; this._book = null; },
    _editable() {
        if (this.data.isSubmitting || this.data.excelParsing) return false;
        if (this._pending) { wx.showToast({ title: '请先完成或结束当前批次', icon: 'none' }); return false; }
        return true;
    },
    onTypeChange(e) {
        if (!this._editable()) return;
        this.setData({ targetType: e.detail.value, assignResult: null });
    },
    onAwardTypeChange(e) {
        if (!this._editable()) return;
        this.setData({ awardType: e.detail.value, awardValue: '', selectedBadge: null, badgeUnavailable: false, badgePickerOpen: false });
        if (e.detail.value === 'badges') this._refreshBadges();
    },
    async _refreshBadges(force = false) {
        const current = pageState.capture(this);
        if (this._badgeRequest) return this._badgeRequest;
        this.setData({ badgesLoading: true, badgeLoadError: '' });
        this._badgeRequest = (async () => {
            try {
                const data = await getApp().getWarehouseCached(force === true);
                if (!current()) return false;
                const availableBadges = (data || []).filter(b => b.source === 'custom' && !b.isArchived && String(b.badgeId || '').startsWith('badge_custom_'));
                const selectedBadge = this.data.awardType === 'badges' ? availableBadges.find(b => b.badgeId === this.data.awardValue) || null : null;

                this.setData({ availableBadges, selectedBadge,
                    badgeUnavailable: this.data.awardType === 'badges' && !!this.data.awardValue && !selectedBadge });
                return true;
            } catch (err) {
                if (current()) this.setData({ badgeLoadError: '徽章列表加载失败，请重新选择或刷新', availableBadges: [], selectedBadge: null });
                return false;
            } finally {
                this._badgeRequest = null;
                if (!this._disposed) this.setData({ badgesLoading: false });
            }
        })();
        return this._badgeRequest;
    },
    async onOpenBadgePicker() {
        if (!this._editable() || this.data.badgesLoading) return;
        const loaded = await this._refreshBadges();
        if (!this._disposed && loaded && !this._pending && this.data.awardType === 'badges') this.setData({ badgePickerOpen: true });
    },
    onCloseBadgePicker() { this.setData({ badgePickerOpen: false }); },
    onSelectBadge(e) {
        if (!this._editable()) return;
        const badge = this.data.availableBadges.find(b => b.badgeId === e.currentTarget.dataset.id);
        if (badge) this.setData({ awardValue: badge.badgeId, selectedBadge: badge, badgeUnavailable: false, badgePickerOpen: false });
    },
    onInput(e) {
        if (!this._editable()) return;
        if (e.currentTarget.dataset.field === 'awardValue' && this.data.awardType === 'badges') return;
        if (['targetValue', 'awardValue', 'reason'].includes(e.currentTarget.dataset.field))
            this.setData({ [e.currentTarget.dataset.field]: e.detail.value });
    },
    async onChooseExcel() {
        if (!this._editable() || this._choosing) return;
        this._choosing = true;
        try {
            const selected = await new Promise((resolve, reject) => wx.chooseMessageFile({
                count: 1, type: 'file', extension: ['xlsx', 'xls', 'csv'], success: resolve, fail: reject
            }));
            if (this._disposed || !selected.tempFiles || !selected.tempFiles.length) return;
            const file = selected.tempFiles[0];
            if (file.size > 5 * 1024 * 1024) throw new Error('文件超过 5 MB，请拆分后导入');
            this._book = null;
            this._studentIds = [];
            await new Promise(resolve => this.setData({ excelParsing: true, preview: null, importError: '', assignResult: null,
                excelFile: { name: file.name, sizeText: `${(file.size / 1024).toFixed(1)} KB` }, sheetNames: [], columns: [], allowInvalid: false }, resolve));
            const read = await new Promise((resolve, reject) => wx.getFileSystemManager().readFile({ filePath: file.path, success: resolve, fail: reject }));
            if (this._disposed) return;
            const Parser = require('../lib/excel-import');
            this._book = Parser.parseWorkbook(read.data, file.name);
            this.setData({ sheetNames: this._book.SheetNames });
            this._selectSheet(0);
        } catch (err) {
            if (!this._disposed && !/cancel/.test(err.errMsg || '')) {
                this._studentIds = [];
                this._book = null;
                this.setData({ preview: null, excelFile: null, sheetNames: [], columns: [], importError: err.message || '文件无法读取，请检查格式或重新选择' });
            }
        } finally {
            this._choosing = false;
            if (!this._disposed) this.setData({ excelParsing: false });
        }
    },
    _selectSheet(index) {
        this._studentIds = [];
        this.setData({ sheetIndex: index, preview: null, columns: [], columnIndex: -1, columnLabel: '请选择学号列', importError: '', allowInvalid: false });
        try {
            const Parser = require('../lib/excel-import');
            const info = Parser.describeSheet(this._book, index);
            this._columns = info.columns;
            this.setData({ columns: info.columns.map(c => c.label) });
            if (info.selected) this._selectColumn(info.columns.findIndex(c => c.index === info.selected.column));
        } catch (err) { this.setData({ importError: err.message }); }
    },
    onSheetChange(e) { if (this._editable()) this._selectSheet(Number(e.detail.value)); },
    onColumnChange(e) { if (this._editable()) this._selectColumn(Number(e.detail.value)); },
    _selectColumn(index) {
        try {
            const result = require('../lib/excel-import').extractStudents(this._book, this.data.sheetIndex, this._columns[index].index);
            this._studentIds = result.studentIds;
            this._rowErrors = result.errors;
            this.setData({ columnIndex: index, columnLabel: this._columns[index].label, allowInvalid: false, importError: '',
                preview: { validCount: result.validCount, duplicateCount: result.duplicateCount, emptyCount: result.emptyCount,
                    errorCount: result.errorCount, errors: result.errors.slice(0, 10), preview: result.preview } });
        } catch (err) { this._studentIds = []; this.setData({ preview: null, importError: err.message }); }
    },
    onAllowInvalid(e) { if (this._editable()) this.setData({ allowInvalid: e.detail.value.includes('allow') }); },
    onCopyErrors() {
        if (this._rowErrors && this._rowErrors.length) wx.setClipboardData({ data: this._rowErrors.map(e => `第${e.row}行：${e.value} — ${e.reason}`).join('\n') });
    },
    onClearExcel() {
        if (!this._editable()) return;
        this._book = null; this._studentIds = []; this._rowErrors = [];
        this.setData({ excelFile: null, preview: null, importError: '', assignResult: null, sheetNames: [], columns: [] });
    },
    onDismissResult() { this.setData({ assignResult: null }); },
    _persist() {

        if (!this._owner || this._token !== getApp().globalData.adminToken) throw new Error('请重新登录后使用批量发放');
        wx.setStorageSync(this._storageKey, this._pending);
    },
    async submit() {
        if (this.data.isSubmitting || this.data.excelParsing) return;
        if (this._pending) { await this._runBatch(); return; }
        const { targetType, targetValue, awardType } = this.data;
        if (targetType === 'excel' && !this._owner) {
            wx.showToast({ title: '请重新登录后使用批量发放', icon: 'none' }); return;
        }
        const awardValue = awardType === 'stars' ? Number(this.data.awardValue) : this.data.awardValue.trim();
        const reason = this.data.reason.trim();
        if (!reason || reason.length > 200 || !awardValue || (awardType === 'stars' && (!Number.isInteger(awardValue) || Math.abs(awardValue) > 10000))) {
            wx.showToast({ title: '请核对奖励数值和发放原由', icon: 'none' }); return;
        }
        if (targetType === 'excel' && (!(this._studentIds || []).length || (this.data.preview.errorCount && !this.data.allowInvalid))) {
            wx.showToast({ title: '请先核对名单并确认错误行处理', icon: 'none' }); return;
        }
        if (targetType !== 'excel' && !targetValue.trim()) { wx.showToast({ title: '请填写目标学号或年级', icon: 'none' }); return; }
        this.setData({ isSubmitting: true });
        try {
            if (awardType === 'badges') {
                if (!await this._refreshBadges(true)) throw new Error('请刷新徽章列表后再提交');
                if (!this.data.selectedBadge) throw new Error('该徽章已不可发放，请重新选择未归档的自定义徽章');
            }
            if (this._disposed) return;
            const answer = await modal({ title: '确认发放', confirmColor: '#07C160', content:
                `${targetType === 'excel' ? '有效学号 ' + this._studentIds.length + ' 人' : '目标：' + targetValue}，${awardType === 'stars' ? '每人 ' + awardValue + ' 星辰' : '徽章「' + this.data.selectedBadge.name + '」'}。\n原由：${reason}` });
            if (!answer.confirm || this._disposed) return;
            if (targetType === 'excel') {
                this._pending = { version: 2, fileName: this.data.excelFile.name, payload: {
                    targetType: 'localBatchV2', batchId: `batch_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`,
                    studentIds: [...this._studentIds].sort(), awardType, awardValue, reason
                } };
                this._persist();
                this.setData({ batchPending: true });
                await this._runBatch();
            } else {
                const res = await callAdminFunction({ name: 'assignReward', data: { targetType, targetValue: targetValue.trim(), awardType, awardValue, reason } });
                if (!res.result || res.result.code !== 0) throw new Error((res.result || {}).msg || '发放未完成');
                await modal({ title: '发放完成', content: `成功更新 ${res.result.data.updated} 人`, showCancel: false });
                if (!this._disposed) wx.navigateBack();
            }
        } catch (err) {
            if (!this._disposed) this.setData({ assignResult: { success: false, msg: err.message || '处理未完成，请重试确认结果' } });
        } finally { if (!this._disposed) this.setData({ isSubmitting: false }); }
    },
    async _runLegacyBatch() {
        if (this._batchRunning) return;
        this._batchRunning = true;
        this.setData({ isSubmitting: true, batchPending: true });
        try {
            const pending = this._pending;
            if (pending.cursor >= pending.payload.studentIds.length) pending.cursor = 0;
            this._persist();
            do {
                const res = await callAdminFunction({ name: 'assignReward', data: { ...pending.payload, cursor: pending.cursor } });
                const result = res.result;
                if (!result || result.code !== 0) throw new Error((result || {}).msg || '服务器未返回处理结果');
                const data = result.data;
                if (!data || !Array.isArray(data.items) || !(data.nextCursor > pending.cursor)) throw new Error('请先部署新版发放服务后重试');
                data.items.forEach(item => { pending.results[item.studentId] = item; });
                pending.cursor = data.nextCursor;
                this._persist();
                if (!this._canContinue()) return;
                this.setData({ progressText: `已处理 ${pending.cursor} / ${pending.payload.studentIds.length} 人` });
            } while (pending.cursor < pending.payload.studentIds.length);
            const items = Object.values(pending.results);
            const unmatched = items.filter(i => i.status === 'unmatched').map(i => i.studentId);
            const failed = items.filter(i => i.status === 'failed');
            const updated = items.filter(i => i.status === 'success').length;
            const skipped = items.filter(i => i.status === 'skipped').length;
            this.setData({ assignResult: { success: true, total: items.length, updated, skipped, unmatched,
                unmatchedText: unmatched.join('、'), failedCount: failed.length,
                failedText: failed.map(i => `${i.studentId}：${i.reason}`).join('\n') } });
            if (!failed.length && !unmatched.length) {
                wx.removeStorageSync(this._storageKey);
                this._pending = null;
                this._studentIds = [];
                this._book = null;
                this.setData({ batchPending: false, excelFile: null, preview: null, progressText: '', sheetNames: [], columns: [] });
            } else this.setData({ progressText: '存在未完成项；继续处理会跳过本批次已成功项，也可结束本批次。' });
        } catch (err) {
            if (!this._disposed) this.setData({ assignResult: { success: false, msg: err.message || '网络异常，点击继续处理可安全恢复' } });
        } finally {
            this._batchRunning = false;
            if (!this._disposed) this.setData({ isSubmitting: false });
        }
    },
    async _finishLegacyBatch() {
        if (!this._pending || this.data.isSubmitting) return;

        if (this._pending.cursor < this._pending.payload.studentIds.length) {
            wx.showToast({ title: '请先继续处理，确认全部结果', icon: 'none' }); return;
        }
        const answer = await modal({ title: '结束本批次', content: '已成功发放的奖励会保留；未完成项将不再继续处理。', confirmText: '结束批次' });
        if (!answer.confirm) return;
        wx.removeStorageSync(this._storageKey); this._pending = null;
        this.setData({ batchPending: false, progressText: '' });
        this.onClearExcel();
    },
    _canContinue() { return this._visible && !this._disposed && this._token === getApp().globalData.adminToken; },
    async _callV2(action, extra = {}) {
        if (this._token !== getApp().globalData.adminToken) throw new Error('登录身份已变化');
        const pending = this._pending;
        const batchId = pending.batchId || pending.payload.batchId;
        const res = await callAdminFunction({ name: 'assignReward', data: { targetType: 'localBatchV2', batchId, action, ...extra } });
        if (!res.result || res.result.code !== 0) throw new Error((res.result || {}).msg || '批次操作未完成，请确认服务已更新后重试');
        if (!res.result.data || res.result.data.version !== 2) throw new Error('请先部署新版批次服务；本批次已保留');
        return res.result.data;
    },
    _showBatch(status) {
        this._batchStatus = status;
        if (!this._canContinue()) return;
        this.setData({ progressText: status.busy ? '当前一段仍在处理中，请稍后继续。' :
            '已核对 ' + status.processed + ' / ' + status.total + ' 人' + (status.state === 'partial' ? '，可重试未完成项或结束批次。' : status.remaining ? '，剩余本轮 ' + status.remaining + ' 人。' : '。'),
            assignResult: { success: true, total: status.total, updated: status.updated, skipped: status.skipped,
                unmatched: status.unmatched, unmatchedText: status.unmatched.join('、'), failedCount: status.failed.length,
                failedText: status.failed.map(x => x.studentId + '：' + x.reason).join('\n') } });
    },
    async _runBatch() {
        if (!this._pending || !this._canContinue() || this._batchRunning) return;
        if (this._pending.version !== 2) return this._runLegacyBatch();
        this._batchRunning = true;
        this.setData({ isSubmitting: true, batchPending: true });
        try {
            const pending = this._pending;
            let status;
            if (pending.payload) {
                status = await this._callV2('create', pending.payload);
                pending.batchId = pending.payload.batchId;
                pending.display = { awardType: pending.payload.awardType, awardValue: pending.payload.awardValue, reason: pending.payload.reason };
                delete pending.payload;
                this._persist();
            } else status = await this._callV2('status');
            if (pending.retryAttempt !== undefined && status.attempt > pending.retryAttempt) { delete pending.retryAttempt; this._persist(); }
            this._showBatch(status);
            if (!this._canContinue() || status.busy) return;
            if (status.state === 'partial') {
                pending.retryAttempt = pending.retryAttempt === undefined ? status.attempt : pending.retryAttempt;
                this._persist();
                status = await this._callV2('retry', { expectedAttempt: pending.retryAttempt });
                delete pending.retryAttempt;
                this._persist();
            }
            while (status.state === 'ready' && this._canContinue()) {
                status = await this._callV2('process');
                this._showBatch(status);
                if (status.busy) break;
            }
            if (['complete','closed'].includes(status.state)) {
                wx.removeStorageSync(this._storageKey);
                this._pending = null; this._studentIds = []; this._book = null;
                if (this._canContinue()) this.setData({ batchPending: false, excelFile: null, preview: null, sheetNames: [], columns: [] });
            }
        } catch (err) {
            if (this._canContinue()) this.setData({ assignResult: { success: false, msg: err.message || '结果待确认，继续处理可恢复原批次' } });
        } finally {
            this._batchRunning = false;
            if (!this._disposed) this.setData({ isSubmitting: false });
        }
    },
    async onFinishBatch() {
        if (!this._pending || this.data.isSubmitting) return;
        if (this._pending.version !== 2) return this._finishLegacyBatch();
        if (this._pending.payload) { wx.showToast({ title: '请先继续处理，确认创建结果', icon: 'none' }); return; }
        this.setData({ isSubmitting: true });
        try {
            const status = await this._callV2('status');
            this._showBatch(status);
            if (status.busy || status.remaining) throw new Error('请先继续处理，确认全部结果');
            const answer = await modal({ title: '结束本批次', content: '已发放奖励保留，未完成项不再继续处理。', confirmText: '结束批次' });
            if (!answer.confirm || !this._canContinue()) return;
            await this._callV2('close');
            wx.removeStorageSync(this._storageKey); this._pending = null;
            this.setData({ batchPending: false, isSubmitting: false, progressText: '' });
            this.onClearExcel();
        } catch (err) { if (this._canContinue()) wx.showToast({ title: err.message, icon: 'none' }); }
        finally { if (!this._disposed) this.setData({ isSubmitting: false }); }
    }
});
