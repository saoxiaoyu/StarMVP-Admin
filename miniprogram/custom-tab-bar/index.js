Component({
    data: {
        selected: 0,
        color: "#8A8A8E",
        selectedColor: "#07C160",
        theme: 'light',
        showTabBar: false,
        hideTabBar: false,
        list: [
            {
                pagePath: "/pages/approve/approve",
                text: "审批",
                iconLight: "/images/Approval_light.png",
                iconDark: "/images/Approval_dark.png",
                iconActive: "/images/Approval_active.png"
            },
            {
                pagePath: "/pages/users/users",
                text: "用户",
                iconLight: "/images/manage_light.png",
                iconDark: "/images/manage_dark.png",
                iconActive: "/images/manage_active.png"
            },
            {
                pagePath: "/pages/publish/publish",
                text: "发布",
                iconLight: "/images/release_light.png",
                iconDark: "/images/release_dark.png",
                iconActive: "/images/release_active.png"
            },
            {
                pagePath: "/pages/warehouse/warehouse",
                text: "仓库",
                iconLight: "/images/design_light.png",
                iconDark: "/images/design_dark.png",
                iconActive: "/images/design_active.png"
            },
            {
                pagePath: "/pages/admin/admin",
                text: "管理",
                iconLight: "/images/appointment_removal_light.png",
                iconDark: "/images/appointment_removal_dark.png",
                iconActive: "/images/appointment_removal_active.png"
            }
        ]
    },

    lifetimes: {
        attached() {
            try {
                const appBase = wx.getAppBaseInfo ? wx.getAppBaseInfo() : (wx.getSystemInfoSync ? wx.getSystemInfoSync() : null);
                this.setData({ theme: (appBase && appBase.theme) || 'light' });
            } catch (_) {}

            this._themeHandler = (res) => {
                const theme = (res && res.theme) || 'light';
                this.setData({ theme });
            };
            if (wx.onThemeChange) {
                wx.onThemeChange(this._themeHandler);
            }
        },
        detached() {
            if (wx.offThemeChange && this._themeHandler) {
                wx.offThemeChange(this._themeHandler);
            }
        }
    },

    methods: {
        switchTab(e) {
            const data = e.currentTarget.dataset;
            const url = data.path;
            if (url && data.index !== this.data.selected && !this._switching) {
                this._switching = true;
                getApp()._tabNavigation = { url, startedAt: Date.now() };
                wx.switchTab({ url, complete: () => { this._switching = false; } });
                this.setData({
                    selected: data.index
                });
            }
        }
    }
});
