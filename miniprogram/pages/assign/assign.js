Page({
    onLoad(options = {}) {
        const query = Object.keys(options).map(key => `${encodeURIComponent(key)}=${encodeURIComponent(options[key])}`).join('&');
        wx.redirectTo({ url: '/subpkg/rewards/assign/assign' + (query ? '?' + query : ''),
            fail: () => wx.showToast({ title: '发放页面打开失败，请重新进入', icon: 'none' }) });
    }
});
