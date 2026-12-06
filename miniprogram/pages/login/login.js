Page({
    data: {
        email: '',
        code: '',
        isSendingCode: false,
        isSubmitting: false,
        countdown: 0,

        currentYear: new Date().getFullYear()
    },

    onReady() {

        const app = getApp();
        const token = (app && app.globalData && app.globalData.adminToken) || wx.getStorageSync('adminToken');
        if (token) {
            const role = (app && app.globalData && app.globalData.adminRole) || (app && app.globalData && app.globalData.adminInfo && app.globalData.adminInfo.role) || wx.getStorageSync('adminRole');
            this.enterWorkspace(role);
        }
    },

    enterWorkspace(role) {
        if (this._redirecting || this._disposed) return;
        this._redirecting = true;
        wx.switchTab({
            url: role === 'super' ? '/pages/approve/approve' : '/pages/users/users',
            complete: () => { this._redirecting = false; }
        });
    },

    onInputEmail(e) { this.setData({ email: e.detail.value }); },
    onInputCode(e) { this.setData({ code: e.detail.value }); },

    async sendCode() {
        if (this.data.countdown > 0 || this.data.isSendingCode) return;

        const { email } = this.data;
        if (!email) {
            wx.showToast({ title: '请输入管理员邮箱', icon: 'none' });
            return;
        }

        this.setData({ isSendingCode: true });
        wx.showLoading({ title: '发送中...', mask: true });

        try {
            const res = await wx.cloud.callFunction({
                name: 'sendAdminCode',
                data: { email }
            });

            if (res.result.code === 0) {
                wx.hideLoading();
                wx.showToast({ title: '验证码已发送', icon: 'success' });
                this.setData({ countdown: 60 });
                this._timer = setInterval(() => {
                    if (this.data.countdown <= 1) {
                        clearInterval(this._timer);
                        this.setData({ countdown: 0 });
                    } else {
                        this.setData({ countdown: this.data.countdown - 1 });
                    }
                }, 1000);
            } else {
                wx.hideLoading();
                setTimeout(() => {
                    wx.showModal({ title: '发送失败', content: res.result.msg, showCancel: false });
                }, 100);
            }
        } catch (err) {
            wx.hideLoading();
            setTimeout(() => {
                wx.showModal({ title: '网络报错详情', content: err.message || '云函数调用失败', showCancel: false });
            }, 100);
            console.error('sendCode Error:', err);
        } finally {
            this.setData({ isSendingCode: false });

        }
    },

    async login() {
        if (this.data.isSubmitting) return;

        const { email, code } = this.data;
        if (!email || !code) {
            wx.showToast({ title: '请填写完整', icon: 'none' });
            return;
        }

        this.setData({ isSubmitting: true });
        wx.showLoading({ title: '验证身份中...', mask: true });

        try {
            const res = await wx.cloud.callFunction({
                name: 'adminLogin',
                data: { email, code }
            });

            if (res.result.code === 0) {
                wx.showToast({ title: '登录成功', icon: 'success' });
                const loginData = { ...res.result.data, email: email.trim().toLowerCase() };
                const role = loginData.role;

                const app = getApp();
                app.setAdminSession(loginData);

                wx.setStorageSync('adminInfo', loginData);
                wx.setStorageSync('adminToken', loginData.token);
                wx.setStorageSync('adminRole', role);

                this.enterWorkspace(role);
            } else {
                wx.hideLoading();
                setTimeout(() => {
                    wx.showModal({ title: '登录失败', content: res.result.msg, showCancel: false });
                }, 100);
            }
        } catch (err) {
            wx.hideLoading();
            setTimeout(() => {
                wx.showToast({ title: '网络错误', icon: 'none' });
            }, 100);
            console.error(err);
        } finally {
            this.setData({ isSubmitting: false });
        }
    },

    onUnload() {
        this._disposed = true;
        if (this._timer) clearInterval(this._timer);
    }
});
