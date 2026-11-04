import { registerPlacementPrimitives } from '../board/placement.js'
import { registerEntityPrimitives } from './entities.js'
import { registerLogicPrimitives } from './logic-settlers.js'

/** Generic helpers for YAML rules: logic and lists, entity queries, costs, board placement. */
export function registerExtraPrimitives(): void {
  registerLogicPrimitives()
  registerEntityPrimitives()
  registerPlacementPrimitives()
}
