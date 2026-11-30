/**
 * 设置里白噪音勾选的点击不要把焦点送进控件。
 * 被裁切的隐藏勾选框在滚动容器里获焦时，浏览器会把设置页滚到空白底部。
 */
export function preventNoiseCheckboxFocusScroll(event: { preventDefault: () => void }): void {
  event.preventDefault();
}

/** label 自己做定位包含块，勾选框铺在这一行里，不使用会裁切到零尺寸的 sr-only。 */
export const NOISE_VISIBILITY_LABEL_CLASS =
  "relative flex items-center gap-1.5 flex-grow cursor-pointer select-none";

export const NOISE_VISIBILITY_INPUT_CLASS =
  "absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0";
