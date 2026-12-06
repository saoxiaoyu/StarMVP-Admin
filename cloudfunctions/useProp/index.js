const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
    const wxContext = cloud.getWXContext();
    const openid = wxContext.FROM_OPENID || wxContext.OPENID;
    const { propId } = event;

    if (!openid) return { code: -1, msg: '获取微信鉴权失败' };
    if (!propId) return { code: -1, msg: 'Missing propId' };

    try {

        const userRes = await db.collection('users').where({ _openid: openid }).get();
        if (userRes.data.length === 0) {
            return { code: -1, msg: '用户不存在' };
        }

        const user = userRes.data[0];
        const props = user.props || [];
        const idx = props.findIndex(p => p.propId === propId || p === propId);

        if (idx === -1) {
            return { code: -1, msg: '未拥有该道具' };
        }

        const removedProp = props.splice(idx, 1)[0];

        await db.collection('users').doc(user._id).update({
            data: {
                props,
                usedProps: _.push({
                    propId,
                    usedAt: new Date()
                })
            }
        });

        return { code: 0, msg: 'Used successfully' };
    } catch (err) {
        console.error(err);
        return { code: -1, msg: 'DB Error' };
    }
};
