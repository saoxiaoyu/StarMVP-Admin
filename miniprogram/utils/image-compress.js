const POSTER_TARGET_WIDTH = 1080;
const POSTER_QUALITY = 82;

const BADGE_TARGET_WIDTH = 400;
const BADGE_QUALITY = 85;

function getImageInfo(src) {
    return new Promise((resolve, reject) => {
        wx.getImageInfo({ src, success: resolve, fail: reject });
    });
}

function canvasResize(filePath, srcWidth, srcHeight, targetWidth, fileType = 'jpg') {
    return new Promise((resolve, reject) => {

        const ratio = targetWidth / srcWidth;
        const destWidth = targetWidth;
        const destHeight = Math.floor(srcHeight * ratio);

        const canvas = wx.createOffscreenCanvas({
            type: '2d',
            width: destWidth,
            height: destHeight,
        });
        const ctx = canvas.getContext('2d');
        const img = canvas.createImage();

        img.onload = () => {
            ctx.drawImage(img, 0, 0, destWidth, destHeight);
            wx.canvasToTempFilePath({
                canvas,
                x: 0, y: 0,
                width: destWidth,
                height: destHeight,
                destWidth,
                destHeight,
                fileType,
                quality: 1,
                success: res => resolve(res.tempFilePath),
                fail: reject,
            });
        };
        img.onerror = reject;
        img.src = filePath;
    });
}

function compressQuality(filePath, quality) {
    return new Promise((resolve, reject) => {
        wx.compressImage({
            src: filePath,
            quality: quality,
            success: res => resolve(res.tempFilePath),
            fail: reject,
        });
    });
}

async function compressImageCustom(filePath, targetWidth, quality, onProgress, preserveAlpha = false) {
    onProgress && onProgress(10);

    const info = await getImageInfo(filePath);
    const sizeOf = path => new Promise((resolve, reject) => wx.getFileSystemManager().getFileInfo({ filePath: path, success: res => resolve(res.size), fail: reject }));
    const originalSize = await sizeOf(filePath);
    const transparent = preserveAlpha && String(info.type).toLowerCase() === 'png';

    onProgress && onProgress(25);

    let currentPath = filePath;

    if (info.width > targetWidth) {
        try {
            currentPath = await canvasResize(filePath, info.width, info.height, targetWidth, transparent ? 'png' : 'jpg');
        } catch (e) {
            console.warn('Canvas resize failed, skipping step 1', e);
        }
        onProgress && onProgress(60);
    } else {
        onProgress && onProgress(60);
    }

    try {
        if (!transparent) currentPath = await compressQuality(currentPath, quality);
    } catch (e) {
        console.warn('Compress quality failed, skipping step 2', e);
    }
    onProgress && onProgress(90);

    const finalSize = await sizeOf(currentPath);

    const resultPath = (finalSize > 0 && finalSize < originalSize)
        ? currentPath
        : filePath;

    onProgress && onProgress(100);

    return {
        path: resultPath,
        originalSize,
        finalSize: Math.min(finalSize, originalSize),
        ratio: originalSize > 0
            ? Math.max(0, Math.round((1 - finalSize / originalSize) * 100))
            : 0,
    };
}

async function compressPoster(filePath, onProgress) {
    return compressImageCustom(filePath, POSTER_TARGET_WIDTH, POSTER_QUALITY, onProgress);
}

async function compressBadge(filePath, onProgress) {
    return compressImageCustom(filePath, BADGE_TARGET_WIDTH, BADGE_QUALITY, onProgress, true);
}

module.exports = { compressPoster, compressBadge };
