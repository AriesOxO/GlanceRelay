'use strict';

function positive(value) { return Number.isFinite(value) && value > 0; }
function inset(value, limit) { return Math.max(0, Math.min(limit, value)); }

function layout(info = {}, menu, size = {}) {
  const width = positive(size.windowWidth) ? size.windowWidth : info.windowWidth;
  const height = positive(size.windowHeight) ? size.windowHeight : info.windowHeight;
  if (!positive(width) || !positive(height)) return { screenStyle: '', headerStyle: '', settingsHeaderStyle: '' };
  const styles = ['--window-height:' + height + 'px'];
  const screenTop = Number.isFinite(info.screenTop) ? Math.max(0, info.screenTop) : 0;
  const screenWidth = positive(info.screenWidth) ? info.screenWidth : width;
  const screenHeight = positive(info.screenHeight) ? info.screenHeight : height;
  const safe = info.safeArea;
  let left = 0; let right = 0;
  if (safe && ['left', 'right', 'top', 'bottom'].every(key => Number.isFinite(safe[key])) &&
      safe.left >= 0 && safe.top >= 0 && safe.right > safe.left && safe.bottom > safe.top) {
    let top; let bottom;
    const shortSide = Math.min(screenWidth, screenHeight);
    const longSide = Math.max(screenWidth, screenHeight);
    if (width > height && safe.right <= shortSide + 1 && safe.bottom > shortSide) {
      // 微信约定 safeArea 使用竖屏正方向坐标；横屏方向无法从窗口尺寸区分，左右均留出较大边距。
      left = right = inset(Math.max(safe.top, longSide - safe.bottom), width / 2);
      top = bottom = inset(Math.max(safe.left, shortSide - safe.right), height / 2);
    } else {
      // 兼容已随横屏旋转的安全区；纵坐标先转换到页面窗口，避免重复扣除系统状态栏。
      const orientedWidth = width > height ? longSide : shortSide;
      left = inset(safe.left, width / 2); right = inset(orientedWidth - safe.right, width / 2);
      top = inset(safe.top - screenTop, height / 2);
      bottom = inset(screenTop + height - safe.bottom, height / 2);
    }
    // 横屏切换时可能同时收到竖屏宽度和横屏高度。若安全区只剩半屏，
    // 放弃这一帧的混合坐标，沿用 WXSS 的系统安全区，胶囊仍独立避让。
    if (width > height && (left + right >= width / 2 || top + bottom >= height / 2)) {
      right = 0;
    } else {
      styles.push('--safe-top:' + top + 'px', '--safe-right:' + right + 'px',
        '--safe-bottom:' + bottom + 'px', '--safe-left:' + left + 'px');
    }
  }
  let headerStyle = right > 0 ? 'padding-right:' + Math.max(0, right - 4) + 'px' : '';
  let settingsHeaderStyle = '';
  if (menu && ['left', 'right', 'top', 'bottom'].every(key => Number.isFinite(menu[key])) &&
      menu.left >= 0 && menu.right > menu.left && menu.right <= width &&
      menu.top >= screenTop && menu.bottom > menu.top && menu.bottom <= screenTop + height) {
    styles.push('--menu-top:' + (menu.top - screenTop) + 'px');
    // 仪表盘保留完整网格，只让标题操作避让；弹层本身已经处于安全区，单独扣除其边距。
    headerStyle = 'padding-right:' + Math.max(0, right - 4, width - 12 - menu.left + 4) + 'px';
    settingsHeaderStyle = 'padding-right:' + Math.max(0, width - right - 12 - menu.left + 4) + 'px';
  }
  return { screenStyle: styles.join(';'), headerStyle, settingsHeaderStyle };
}

module.exports = { layout };
