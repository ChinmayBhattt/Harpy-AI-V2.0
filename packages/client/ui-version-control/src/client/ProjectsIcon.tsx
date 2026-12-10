/** Sidebar navigation icon for Projects. */

import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/** Render stacked-projects icon matching the sidebar design. */
export function ProjectsIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 4h10" />
      <path d="M5 8h14" />
      <rect x="4" y="11" width="16" height="9" rx="2.5" />
    </svg>
  )
}
