function syncTabBar(page, index) {
    if (typeof page.getTabBar !== 'function') return;
    const bar = page.getTabBar();
    if (!bar) return;

    const app = getApp();

    const role = (app && app.globalData && app.globalData.adminRole) || (app && app.globalData && app.globalData.adminInfo && app.globalData.adminInfo.role) || wx.getStorageSync('adminRole');

    bar.setData({
        selected: index,
        showTabBar: role === 'super',
    });
}

function setTabBarHidden(page, hidden) {
    if (typeof page.getTabBar !== 'function') return;
    const bar = page.getTabBar();
    if (bar) {
        bar.setData({ hideTabBar: hidden });
    }
}

module.exports = { syncTabBar, setTabBarHidden };
