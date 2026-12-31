export type SessionId = string
export type ReplyBlock = { kind: string; text?: string }
export type ReplyData = {
  turn: number
  step?: number
  status: string
  blocks: readonly ReplyBlock[]
  finalNode?: { seq: number }
}
export type Reply = { kind: string; data: ReplyData }
export type Nodes = { get(key: string): Reply | undefined }
export type Turn = {
  turn: number
  status: 'open' | 'closed' | 'unknown'
  end?: { data: { reason: { kind: string } } }
  data: { get(key: string): unknown }
}
export type Timeline = { turnOrder: readonly number[]; turns: ReadonlyMap<number, Turn> }
export type ChatState = { nodes: Nodes; timeline: Timeline }
export type TurnFact = { turn: number; status: string; reason: string; closing: number | null }
export type Heading = { el: HTMLElement; level: number; text: string }
export type OutlineData = { eligible: boolean; items: Heading[] }
export type OutlineValue = {
  id: SessionId
  root: HTMLElement
  row: HTMLElement
  items: Heading[]
  active: number
}
export type EmptyValue = {
  id: SessionId
  root: HTMLElement
  row?: HTMLElement
  empty: 'empty' | 'generating'
}
export type State = OutlineValue | EmptyValue | null
export type Cleanup = () => void
export type LocaleKey =
  | 'title'
  | 'open'
  | 'close'
  | 'empty'
  | 'generating'
  | 'pin'
  | 'pinTitle'
  | 'unpinTitle'
  | 'dock'
  | 'dockTitle'
  | 'float'
  | 'floatTitle'
  | 'dragTitle'
  | 'resizeWidth'
  | 'resizeWidthTitle'
  | 'resize'
  | 'resizeTitle'
