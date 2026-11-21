export type Term = {
  id: number;
  phrase: string;
  meaning: string | null;
  contentVersion: number;
  learnt?: boolean;
  learningScore?: number;
  learningThreshold?: number;
  successCount?: number;
  nextReviewAt?: string | null;
  learningSnapshot?: string;
  priority?: number;
  observedFrequency?: number | null;
  sourceId?: number;
  example?: string;
};

export type CreateTermDTO = {
  term: Omit<Term, 'id' | 'contentVersion'>;
};

export type UpdateTermDTO = {
  term: Partial<Pick<Term, 'phrase' | 'meaning'>>;
  expectedContentVersion?: number;
};
