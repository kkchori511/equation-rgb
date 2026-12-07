export type SignalColor = 'green' | 'yellow' | 'red'

export type GameMode = 'classic' | 'highschool'

export type SubjectId =
  | 'all'
  | 'common-1'
  | 'common-2'
  | 'algebra'
  | 'calculus-1'
  | 'probability'
  | 'calculus-2'
  | 'geometry'

export interface SubjectMeta {
  id: Exclude<SubjectId, 'all'>
  name: string
  category: string
  color: string
  softBg: string
  badge: string
  description: string
  recommendedLength: string
  recommendedTokenLength: number
  availableTokenLengths: number[]
  templateCount: number
  variantCount: number
}

export interface Puzzle {
  id: string
  mode: GameMode
  subject: SubjectId
  unit?: string
  title?: string
  /** Exact token array. Length is 9 for Classic, variable (9~13) for High School Math. */
  tokens: string[]
  /** Condition shown upfront to make hidden math notation unambiguous */
  given?: string
  hint?: string
  explanation?: string
}

export interface GuessRow {
  tokens: string[]
  signals: SignalColor[]
  isSolved: boolean
  submittedAt: number
}

export interface TokenKeyGroup {
  label: string
  tokens: string[]
}
