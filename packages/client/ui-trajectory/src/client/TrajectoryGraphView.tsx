/**
 * Interactive n8n-style node-and-edge graph view over the session trajectory.
 * Main events flow vertically in sequence while TOOL -> SUBTOOL sub-calls
 * branch horizontally with smooth Bezier edges. Clicking any block opens a
 * detail drawer showing its full content.
 */

import { useCallback, useMemo, useRef, useState } from 'react'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { deriveTrajectoryLayout } from './layout.ts'
import { trajectoryRecordId, type TrajectoryCellKind, type TrajectoryCellProps } from './trajectory-record.ts'
import css from './TrajectoryGraphView.module.css'

const MAIN_X = 64
const SUBTOOL_OFFSET_X = 286
const NODE_WIDTH = 220
const SUBTOOL_WIDTH = 196
const NODE_HEIGHT = 58
const SUBTOOL_HEIGHT = 50
const ROW_GAP = 30
const SUBTOOL_GAP = 16
const START_Y = 48

interface GraphNode {
  id: string
  x: number
  y: number
  width: number
  height: number
  cell: TrajectoryCellProps
  isSubtool: boolean
}

interface GraphEdge {
  id: string
  d: string
  kind: 'main' | 'branch'
  isError?: boolean
}

function badgeLabel(kind: TrajectoryCellKind): string {
  switch (kind) {
    case 'system': return 'SYSTEM'
    case 'context': return 'CONTEXT'
    case 'user': return 'USER'
    case 'message': return 'ASSISTANT'
    case 'tool': return 'TOOL'
    case 'subtool': return 'SUBTOOL'
    case 'compacted': return 'COMPACTED'
  }
}

function badgeClass(kind: TrajectoryCellKind): string {
  switch (kind) {
    case 'system': return css.badgeSystem ?? ''
    case 'context': return css.badgeContext ?? ''
    case 'user': return css.badgeUser ?? ''
    case 'message': return css.badgeMessage ?? ''
    case 'tool': return css.badgeTool ?? ''
    case 'subtool': return css.badgeSubtool ?? ''
    case 'compacted': return css.badgeCompacted ?? ''
  }
}

function formatDuration(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds)) return null
  if (seconds < 1) return `${Math.round(seconds * 1000)}ms`
  return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`
}

function buildGraph(cells: readonly TrajectoryCellProps[]): {
  nodes: GraphNode[]
  edges: GraphEdge[]
  width: number
  height: number
} {
  const nodes: GraphNode[] = []
  const edges: GraphEdge[] = []
  let y = START_Y
  let prevMain: GraphNode | null = null
  let activeTool: GraphNode | null = null
  let subIndex = 0
  let maxRight = MAIN_X + NODE_WIDTH + 120

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i]!
    if (cell.requestOnly) continue
    const id = trajectoryRecordId(cell)

    if (cell.kind === 'subtool' && activeTool !== null) {
      const subY = activeTool.y + subIndex * (SUBTOOL_HEIGHT + SUBTOOL_GAP)
      const subX = activeTool.x + SUBTOOL_OFFSET_X
      const subNode: GraphNode = {
        id: `${id}-${i}`,
        x: subX,
        y: subY,
        width: SUBTOOL_WIDTH,
        height: SUBTOOL_HEIGHT,
        cell,
        isSubtool: true,
      }
      nodes.push(subNode)
      maxRight = Math.max(maxRight, subX + SUBTOOL_WIDTH + 120)

      const startX = activeTool.x + activeTool.width
      const startY = activeTool.y + activeTool.height / 2
      const endX = subNode.x
      const endY = subNode.y + subNode.height / 2
      const cpOffset = Math.max(36, (endX - startX) * 0.5)
      edges.push({
        id: `b-${activeTool.id}-${subNode.id}`,
        d: `M ${startX} ${startY} C ${startX + cpOffset} ${startY}, ${endX - cpOffset} ${endY}, ${endX} ${endY}`,
        kind: 'branch',
        ...(cell.isError ? { isError: true } : {}),
      })
      subIndex++
      y = Math.max(y, subY + SUBTOOL_HEIGHT + ROW_GAP)
      continue
    }

    const node: GraphNode = {
      id: `${id}-${i}`,
      x: MAIN_X,
      y,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      cell,
      isSubtool: false,
    }
    nodes.push(node)

    if (prevMain !== null) {
      const startX = prevMain.x + prevMain.width / 2
      const startY = prevMain.y + prevMain.height
      const endX = node.x + node.width / 2
      const endY = node.y
      const midY = (startY + endY) / 2
      edges.push({
        id: `m-${prevMain.id}-${node.id}`,
        d: `M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`,
        kind: 'main',
        ...(cell.isError ? { isError: true } : {}),
      })
    }

    prevMain = node
    if (cell.kind === 'tool') {
      activeTool = node
      subIndex = 0
    } else {
      activeTool = null
      subIndex = 0
    }
    y += NODE_HEIGHT + ROW_GAP
  }

  return { nodes, edges, width: maxRight, height: Math.max(420, y + 80) }
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const onCopy = useCallback(() => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => { setCopied(false) }, 1200)
    })
  }, [text])
  return (
    <button type="button" className={css.copyBtn} onClick={onCopy}>
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

function NodeDrawer({ node, onClose }: { node: GraphNode; onClose: () => void }) {
  const { cell } = node
  const duration = formatDuration(cell.timeSeconds)
  const inputText = cell.inputDetail ?? (cell.systemPromptDetail || undefined)
  const outputText = cell.outputDetail ?? (cell.result || undefined)
  const thinkingText = cell.thinkingDetail

  return (
    <aside className={css.drawer} aria-label="Node details">
      <div className={css.drawerHeader}>
        <div className={css.drawerTitleRow}>
          <span className={`${css.badge} ${badgeClass(cell.kind)}`}>{badgeLabel(cell.kind)}</span>
          <span className={css.drawerIndex}>#{cell.index}</span>
          {cell.isError && <span className={css.drawerError}>Error</span>}
        </div>
        <button type="button" className={css.closeBtn} onClick={onClose} aria-label="Close details">
          ×
        </button>
      </div>
      <div className={css.drawerBody}>
        <div className={css.drawerSummary}>{cell.text || cell.toolName || badgeLabel(cell.kind)}</div>
        <div className={css.drawerMetaGrid}>
          {cell.toolName && <span className={css.metaPill}>Tool: {cell.toolName}</span>}
          {duration && <span className={css.metaPill}>{duration}</span>}
          {cell.input !== undefined && <span className={css.metaPill}>In: {cell.input} tok</span>}
          {cell.output !== undefined && <span className={css.metaPill}>Out: {cell.output} tok</span>}
          {cell.think !== undefined && <span className={css.metaPill}>Think: {cell.think} tok</span>}
        </div>

        {thinkingText && (
          <div className={css.section}>
            <div className={css.sectionHeader}>
              <span className={css.sectionTitle}>Reasoning</span>
              <CopyButton text={thinkingText} />
            </div>
            <pre className={css.pre}>{thinkingText}</pre>
          </div>
        )}

        {inputText && (
          <div className={css.section}>
            <div className={css.sectionHeader}>
              <span className={css.sectionTitle}>{cell.kind === 'tool' || cell.kind === 'subtool' ? 'Arguments / Input' : 'Content'}</span>
              <CopyButton text={inputText} />
            </div>
            <pre className={css.pre}>{inputText}</pre>
          </div>
        )}

        {outputText && (
          <div className={css.section}>
            <div className={css.sectionHeader}>
              <span className={css.sectionTitle}>{cell.isError ? 'Error Output' : 'Output / Result'}</span>
              <CopyButton text={outputText} />
            </div>
            <pre className={`${css.pre} ${cell.isError ? css.preError : ''}`}>{outputText}</pre>
          </div>
        )}

        {!thinkingText && !inputText && !outputText && (
          <div className={css.stats}>No additional detail recorded for this node.</div>
        )}
      </div>
    </aside>
  )
}

export function TrajectoryGraphView({
  useTrajectory, t,
}: ConvViewProps & PropsLocale<'trajectory'>) {
  const snapshot = useTrajectory(value => value)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragStart = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)

  const layout = useMemo(() => deriveTrajectoryLayout({
    systemPrompts: snapshot.systemPrompts,
    nodes: snapshot.eventNodes,
    partial: snapshot.partial,
    runningCalls: snapshot.runningCalls,
    requests: snapshot.requests,
    callSchemas: snapshot.callSchemas,
  }, t), [snapshot, t])

  const cells = useMemo(() => {
    const out: TrajectoryCellProps[] = []
    for (const turn of layout) {
      for (const group of turn.groups) {
        for (const cell of group.cells) out.push(cell)
      }
    }
    return out
  }, [layout])

  const graph = useMemo(() => buildGraph(cells), [cells])
  const selectedNode = useMemo(
    () => (selectedId === null ? null : graph.nodes.find(n => n.id === selectedId) ?? null),
    [graph.nodes, selectedId],
  )

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button[data-graph-node]')) return
    dragStart.current = { x: event.clientX, y: event.clientY, ox: offset.x, oy: offset.y }
    setDragging(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }, [offset])

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStart.current
    if (!start) return
    setOffset({ x: start.ox + (event.clientX - start.x), y: start.oy + (event.clientY - start.y) })
  }, [])

  const onPointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart.current) return
    dragStart.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }, [])

  const onWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      const delta = event.deltaY < 0 ? 0.1 : -0.1
      setZoom(prev => Math.max(0.35, Math.min(2, Number((prev + delta).toFixed(2)))))
      return
    }
    setOffset(prev => ({ x: prev.x - event.deltaX, y: prev.y - event.deltaY }))
  }, [])

  const resetView = useCallback(() => {
    setZoom(1)
    setOffset({ x: 0, y: 0 })
  }, [])

  return (
    <div className={css.root} data-testid="trajectory-graph-view">
      <div className={css.toolbar}>
        <div className={css.toolbarLeft}>
          <span className={css.stats}>
            {graph.nodes.length} nodes · {graph.edges.length} edges
          </span>
          <div className={css.legend}>
            <span className={css.legendChip}><span className={css.legendDot} style={{ background: '#b8aea4' }} />System</span>
            <span className={css.legendChip}><span className={css.legendDot} style={{ background: '#55d68a' }} />Context</span>
            <span className={css.legendChip}><span className={css.legendDot} style={{ background: '#e6b95c' }} />User</span>
            <span className={css.legendChip}><span className={css.legendDot} style={{ background: '#df9678' }} />Assistant</span>
            <span className={css.legendChip}><span className={css.legendDot} style={{ background: '#f2a44e' }} />Tool</span>
            <span className={css.legendChip}><span className={css.legendDot} style={{ background: '#d69c65' }} />Subtool</span>
          </div>
        </div>
        <div className={css.controls}>
          <button
            type="button"
            className={css.controlBtn}
            onClick={() => { setZoom(z => Math.max(0.35, Number((z - 0.15).toFixed(2)))) }}
            aria-label="Zoom out"
          >
            −
          </button>
          <span className={css.zoomLabel}>{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className={css.controlBtn}
            onClick={() => { setZoom(z => Math.min(2, Number((z + 0.15).toFixed(2)))) }}
            aria-label="Zoom in"
          >
            +
          </button>
          <button type="button" className={css.controlBtn} onClick={resetView}>
            Reset
          </button>
        </div>
      </div>

      <div className={css.workspace}>
        <div
          className={`${css.viewport} ${dragging ? css.viewportDragging : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onWheel={onWheel}
          onClick={(event) => {
            if (!(event.target as HTMLElement).closest('button[data-graph-node]')) {
              setSelectedId(null)
            }
          }}
        >
          {graph.nodes.length === 0 ? (
            <div className={css.empty}>No execution steps yet. Send a message to see the node graph.</div>
          ) : (
            <div
              className={css.canvas}
              style={{
                width: graph.width,
                height: graph.height,
                transform: `translate(calc(-50% + ${offset.x}px), ${offset.y}px) scale(${zoom})`,
              }}
            >
              <svg className={css.edgesLayer} width={graph.width} height={graph.height}>
                {graph.edges.map(edge => (
                  <path
                    key={edge.id}
                    d={edge.d}
                    className={`${edge.kind === 'branch' ? css.edgeBranch : css.edgeMain} ${edge.isError ? css.edgeError : ''}`}
                  />
                ))}
              </svg>

              {graph.nodes.map((node) => {
                const { cell } = node
                const selected = selectedNode?.id === node.id
                const duration = formatDuration(cell.timeSeconds)
                return (
                  <button
                    key={node.id}
                    type="button"
                    data-graph-node="true"
                    className={`${css.node} ${node.isSubtool ? css.nodeSubtool : ''} ${selected ? css.nodeSelected : ''} ${cell.isError ? css.nodeError : ''}`}
                    style={{ left: node.x, top: node.y, width: node.width, minHeight: node.height }}
                    onClick={(event) => {
                      event.stopPropagation()
                      setSelectedId(node.id)
                    }}
                  >
                    {!node.isSubtool && <span className={css.portTop} />}
                    {!node.isSubtool && <span className={css.portBottom} />}
                    {cell.kind === 'tool' && <span className={css.portRight} />}
                    {node.isSubtool && <span className={css.portLeft} />}
                    <div className={css.nodeHeader}>
                      <span className={`${css.badge} ${badgeClass(cell.kind)}`}>
                        {badgeLabel(cell.kind)}
                      </span>
                      <span className={css.nodeMeta}>
                        {cell.isError && <span className={css.errorDot} title="Error" />}
                        {duration ?? `#${cell.index}`}
                      </span>
                    </div>
                    <div className={css.nodeText}>
                      {cell.text || cell.toolName || badgeLabel(cell.kind)}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {selectedNode && (
          <NodeDrawer node={selectedNode} onClose={() => { setSelectedId(null) }} />
        )}
      </div>
    </div>
  )
}
