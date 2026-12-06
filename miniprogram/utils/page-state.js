function show(page) {
  page._visible = true;
  page._disposed = false;
  const app = getApp();
  const mark = app._tabNavigation;
  if (mark && mark.url.replace(/^\//, '') === page.route) {
    const metrics = app.globalData.navigationMetrics || (app.globalData.navigationMetrics = []);
    metrics.push({ route: page.route, onShowMs: Date.now() - mark.startedAt, time: Date.now() });
    if (metrics.length > 100) metrics.shift();
    app._tabNavigation = null;
  }
}
function hide(page) { page._visible = false; page._viewVersion = (page._viewVersion || 0) + 1; }
function capture(page) {
  const app = getApp(), token = app.globalData.adminToken, epoch = app._sessionEpoch || 0, view = page._viewVersion || 0;
  return () => !page._disposed && page._visible !== false && token === app.globalData.adminToken && epoch === (app._sessionEpoch || 0) && view === (page._viewVersion || 0);
}
module.exports = { show, hide, capture };
