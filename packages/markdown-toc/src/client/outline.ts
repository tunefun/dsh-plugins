import type { Heading, OutlineData, Reply, Timeline, TurnFact } from './types'

export const assistant =
  '[data-chat-flow-kind="assistant-step"]:not([data-chat-group-part="reasoning"]):not([data-turn-process-hidden])'

/** Count only assistant text, never reasoning, tool calls or message chrome. */
function qualifies(node: Reply | undefined) {
  if (node?.kind !== 'assistant-step') return false
  let count = 0
  for (const block of node.data.blocks) {
    if (block.kind !== 'text' || !block.text) continue
    for (const char of block.text) if (!/\s/u.test(char) && ++count > 1000) return true
  }
  return false
}

/** Use DSH's rendered Markdown, including Setext headings, as the outline source. */
export function extractOutline(row: HTMLElement): Heading[] {
  const items: Heading[] = []
  for (const el of row.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')) {
    if (
      el.closest('pre,code,[data-variant="think"],[data-footnotes],[hidden]') ||
      !el.getClientRects().length
    )
      continue
    const text = el.textContent.trim() || el.querySelector('img')?.alt
    if (text) items.push({ el, level: Number(el.tagName[1]), text })
  }
  return items
}

export function measureOutline(row: HTMLElement, node: Reply | undefined): OutlineData {
  if (!qualifies(node)) return { eligible: false, items: [] }
  const items = extractOutline(row)
  return items.length >= 3 ? { eligible: true, items } : { eligible: false, items: [] }
}

/** Stable over token deltas: only Turn lifecycle and closing-reply facts change this string. */
export function turnSignal(timeline: Timeline): string {
  const facts: TurnFact[] = []
  for (const turnNumber of timeline.turnOrder) {
    const turn = timeline.turns.get(turnNumber)
    if (!turn) continue
    const tail = turn.data.get('turn-tail') as
      | { closing?: { finalNode?: { seq?: number } } | null }
      | undefined
    facts.push({
      turn: turnNumber,
      status: turn.status,
      reason: turn.end?.data.reason.kind ?? '',
      closing: tail?.closing?.finalNode?.seq ?? null,
    })
  }
  return JSON.stringify(facts)
}

function parseTurnSignal(signal: string): TurnFact[] {
  try {
    const facts = JSON.parse(signal) as unknown
    return Array.isArray(facts) ? (facts as TurnFact[]) : []
  } catch {
    return []
  }
}

/** Only an observed open -> completed Turn closing on this exact final reply qualifies. */
export function completedFinalReplies(previous: string, current: string) {
  const before = new Map(parseTurnSignal(previous).map((fact) => [fact.turn, fact]))
  return parseTurnSignal(current)
    .filter(
      (fact) =>
        fact.status === 'closed' &&
        fact.reason === 'completed' &&
        fact.closing !== null &&
        before.get(fact.turn)?.status === 'open',
    )
    .map((fact) => ({ turn: fact.turn, seq: fact.closing as number }))
}
