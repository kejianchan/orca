// 宿主组件目录版本只判断一次：新旧属性不混用（旧版收到带 tone 的选项会让整个下拉消失）。
import { ui } from 'orca'

export const RICH = ui.catalog >= 5
// Steps 晚于目录版本 5 的首版加入，须单独判断。
export const HAS_STEPS = RICH && ui.has('Steps')
// 旧版收到 Image 的 source / zoom 会整棵树报错。
export const SHOT_IMAGES = ui.catalog >= 6
// ImageInput 从目录版本 7 起。
export const SHOT_INPUT = ui.catalog >= 7
