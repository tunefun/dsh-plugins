/** Text search over the rendered messages (assistant replies and user messages) of one conversation. */

export interface TextSegment {
  readonly node: Text
  readonly start: number
  readonly end: number
}

export interface RawSearchText {
  /** Concatenated text of every searched row, with block separators. */
  readonly text: string
  /** Raw offsets of inserted block separators. */
  readonly separators: ReadonlySet<number>
  /** Ranges of `text` contributed by each DOM text node. */
  readonly segments: readonly TextSegment[]
}

export interface RawRange {
  readonly start: number
  readonly end: number
}

export interface RawSearchResult {
  readonly matches: readonly RawRange[]
  readonly total: number
  readonly truncated: boolean
}

export interface ConversationSearchResult {
  readonly ranges: readonly Range[]
  readonly truncated: boolean
}

/** Most ranges kept for highlighting and navigation; larger replies still report the full count. */
export const MAX_MATCHES = 2000

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'FIGURE',
  'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'MAIN', 'NAV', 'OL', 'P', 'PRE',
  'SECTION', 'TABLE', 'TBODY', 'TFOOT', 'THEAD', 'TR', 'UL',
])

const SKIP_TAGS = new Set([
  'BUTTON', 'CANVAS', 'INPUT', 'NOSCRIPT', 'OPTION', 'PROGRESS', 'SCRIPT', 'SELECT', 'STYLE',
  'SVG', 'TEMPLATE', 'TEXTAREA',
])

const EXCLUDE_SELECTOR = '[data-text-interaction-exclude], [data-code-block-banner], [data-clock], [inert], .sr-only, .katex-mathml'

/**
 * Rendered message rows that participate in search: assistant reply bodies,
 * user messages, steering messages, and answers to agent questions.
 * Reasoning/tool/context rows and the message action bars (clock, copy,
 * branch) stay outside.
 */
export const SEARCH_ROW_SELECTOR = [
  '[data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]',
  '[data-chat-flow-kind="user"]',
  '[data-chat-flow-kind="steering"]',
  '[data-chat-flow-kind="question-reply"]',
].join(',')

/**
 * Collect the rendered message rows inside one conversation scrollport.
 * @param scrollRoot - the conversation's scroll container.
 * @returns rows in document order.
 */
export function collectSearchRows(scrollRoot: HTMLElement): HTMLElement[] {
  return Array.from(scrollRoot.querySelectorAll<HTMLElement>(SEARCH_ROW_SELECTOR))
}

/**
 * Flatten the text of the given rows into one searchable string.
 * Block boundaries become explicit separators, so matches never span paragraphs, rows, or list items.
 * Hidden `until-found` subtrees stay searchable; a reveal is triggered when navigating to them.
 * @param rows - message rows in document order.
 * @returns the raw text with its segment and separator map.
 */
export function buildRawSearchText(rows: readonly HTMLElement[]): RawSearchText {
  const parts: string[] = []
  const separators = new Set<number>()
  const segments: TextSegment[] = []
  let length = 0
  let lastChar = ''

  const pushSeparator = (): void => {
    if (length === 0 || lastChar === '\n') return
    separators.add(length)
    parts.push('\n')
    length += 1
    lastChar = '\n'
  }

  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      const data = (node as Text).data
      if (data.length === 0) return
      const start = length
      parts.push(data)
      length += data.length
      segments.push({ node: node as Text, start, end: length })
      lastChar = data[data.length - 1] as string
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    const tag = el.tagName
    if (tag === 'BR') {
      pushSeparator()
      return
    }
    if (SKIP_TAGS.has(tag)) return
    const hidden = el.getAttribute('hidden')
    if (hidden !== null && hidden !== 'until-found') return
    if (el.matches(EXCLUDE_SELECTOR)) return
    if (el.getAttribute('aria-hidden') === 'true' && el.closest('.katex') === null) return
    const block = BLOCK_TAGS.has(tag) || tag === 'LI' || tag === 'TD' || tag === 'TH'
    if (block) pushSeparator()
    for (let child = el.firstChild; child !== null; child = child.nextSibling) walk(child)
    if (block) pushSeparator()
  }

  for (const row of rows) {
    if (row.childNodes.length === 0) continue
    const hidden = row.getAttribute('hidden')
    if ((hidden !== null && hidden !== 'until-found') || row.hasAttribute('inert')) continue
    if (row.getAttribute('aria-hidden') === 'true') continue
    pushSeparator()
    for (let child = row.firstChild; child !== null; child = child.nextSibling) walk(child)
  }
  return { text: parts.join(''), separators, segments }
}

/** Whitespace code points matched by JavaScript `\s`. */
function isWhitespace(code: number): boolean {
  return code === 9 || code === 10 || code === 11 || code === 12 || code === 13 || code === 32
    || code === 160 || code === 5760 || (code >= 8192 && code <= 8202) || code === 8232 || code === 8233
    || code === 8239 || code === 8287 || code === 12288 || code === 65279
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Normalize search whitespace so a phrase matches across rendered soft line breaks.
 * @param value - typed query or raw text.
 * @returns the value with each whitespace run replaced by one space.
 */
export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ')
}

function overlapsSegments(segments: readonly TextSegment[], start: number, end: number): boolean {
  let low = 0
  let high = segments.length
  while (low < high) {
    const mid = (low + high) >> 1
    if ((segments[mid] as TextSegment).end <= start) low = mid + 1
    else high = mid
  }
  const segment = segments[low]
  return segment !== undefined && segment.start < end
}

function crossesSeparator(separators: ReadonlySet<number>, start: number, end: number): boolean {
  if (separators.size === 0) return false
  for (let index = start; index < end; index += 1) {
    if (separators.has(index)) return true
  }
  return false
}

/**
 * Find literal, case-insensitive occurrences in raw text, mapping each back to raw offsets.
 * @param raw - raw text and its segment map.
 * @param query - typed search text; whitespace runs are normalized.
 * @param limit - maximum matches returned.
 * @returns bounded matches, the full accepted count, and whether the count exceeded the limit.
 */
export function searchRawText(raw: RawSearchText, query: string, limit: number): RawSearchResult {
  const needle = normalizeWhitespace(query)
  if (needle.trim() === '') return { matches: [], total: 0, truncated: false }
  const source = raw.text
  // Normalize whitespace runs to one space while recording each normalized
  // character's raw offset. Chunked copies keep this cheap for large replies.
  const map = new Int32Array(source.length)
  let normalized = ''
  let normalizedLength = 0
  let index = 0
  while (index < source.length) {
    if (isWhitespace(source.charCodeAt(index))) {
      let next = index + 1
      while (next < source.length && isWhitespace(source.charCodeAt(next))) next += 1
      normalized += ' '
      map[normalizedLength] = index
      normalizedLength += 1
      index = next
    } else {
      let next = index + 1
      while (next < source.length && !isWhitespace(source.charCodeAt(next))) next += 1
      normalized += source.slice(index, next)
      for (let offset = index; offset < next; offset += 1) {
        map[normalizedLength] = offset
        normalizedLength += 1
      }
      index = next
    }
  }
  const pattern = new RegExp(escapeRegExp(needle), 'gi')
  const matches: RawRange[] = []
  let total = 0
  for (let match = pattern.exec(normalized); match !== null; match = pattern.exec(normalized)) {
    const length = match[0].length
    if (length === 0) {
      pattern.lastIndex += 1
      continue
    }
    const start = map[match.index] as number
    const end = (map[match.index + length - 1] ?? start) + 1
    if (!overlapsSegments(raw.segments, start, end)) continue
    if (crossesSeparator(raw.separators, start, end)) continue
    total += 1
    if (matches.length < limit) matches.push({ start, end })
  }
  return { matches, total, truncated: total > limit }
}

/**
 * Convert a raw text range into a DOM Range over the original text nodes.
 * @param raw - raw text and its segment map.
 * @param match - raw offsets from {@link searchRawText}.
 * @returns the DOM Range, or null when the range has no text content.
 */
export function rawRangeToRange(raw: RawSearchText, match: RawRange): Range | null {
  const segments = raw.segments
  let low = 0
  let high = segments.length
  while (low < high) {
    const mid = (low + high) >> 1
    if ((segments[mid] as TextSegment).end <= match.start) low = mid + 1
    else high = mid
  }
  const first = segments[low]
  if (first === undefined) return null
  low = 0
  high = segments.length
  while (low < high) {
    const mid = (low + high) >> 1
    if ((segments[mid] as TextSegment).start < match.end) low = mid + 1
    else high = mid
  }
  const last = segments[low - 1]
  if (last === undefined || last.start >= match.end) return null
  const startOffset = Math.max(match.start, first.start) - first.start
  const endOffset = Math.min(match.end, last.end) - last.start
  if (first === last && startOffset >= endOffset) return null
  const range = first.node.ownerDocument.createRange()
  range.setStart(first.node, startOffset)
  range.setEnd(last.node, endOffset)
  return range
}

/**
 * Find every occurrence of the query in the rendered assistant replies and user messages.
 * @param scrollRoot - the conversation's scroll container.
 * @param query - typed search text.
 * @param limit - maximum ranges returned.
 * @returns ranges in document order and whether the count exceeded the limit.
 */
export function searchConversation(
  scrollRoot: HTMLElement,
  query: string,
  limit = MAX_MATCHES,
): ConversationSearchResult {
  const raw = buildRawSearchText(collectSearchRows(scrollRoot))
  const result = searchRawText(raw, query, limit)
  const ranges: Range[] = []
  for (const match of result.matches) {
    const range = rawRangeToRange(raw, match)
    if (range !== null) ranges.push(range)
  }
  return { ranges, truncated: result.truncated }
}

/**
 * Hidden-until-found ancestors between a node and the conversation root, innermost first.
 * @param node - a match boundary.
 * @param root - the conversation scroll container.
 * @returns elements whose `beforematch` listener reveals collapsed content.
 */
export function hiddenUntilFoundAncestors(node: Node, root: HTMLElement): HTMLElement[] {
  const found: HTMLElement[] = []
  let element: Element | null = node.nodeType === 1 ? node as Element : node.parentElement
  while (element !== null && element !== root) {
    if (element.getAttribute('hidden') === 'until-found') found.push(element as HTMLElement)
    element = element.parentElement
  }
  return found
}
