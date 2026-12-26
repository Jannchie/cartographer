/**
 * 鼠标点过的选项不留焦点：方向键仍归舞台（平移地图、移动镜头），用键盘走到的才由控件自己换选。
 * 挂在控件的 click 上；键盘触发的点击 detail 为 0
 */
export function releaseFocus(e: MouseEvent) {
  if (e.detail) (document.activeElement as HTMLElement | null)?.blur()
}
