/** Harpy AI winged icon for the running Chat status. */
import { FishLogo } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './ChatView.module.css'

/**
 * Render the decorative Harpy AI running icon beside the live turn clock.
 * @returns Harpy AI mark element.
 */
export function RunningWhaleTail() {
  return (
    <span className={css.runningIcon} aria-hidden="true">
      <FishLogo size={16} />
    </span>
  )
}
