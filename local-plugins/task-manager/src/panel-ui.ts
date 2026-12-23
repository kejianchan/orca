// 宿主组件目录版本只判断一次：新旧属性不混用（旧版收到带 tone 的选项会让整个下拉消失）。
import { ui } from 'orca'

export const RICH = ui.catalog >= 5
