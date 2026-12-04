export type Term = {
  id: number;
  phrase: string;
  meaning: string | null;
  learnt?: boolean;
  learningThreshold?: number;
  successCount?: number;
  lastReviewedAt?: string | null;
  learningSnapshot?: string;
  priority?: number;
  observedFrequency?: number | null;
  sourceId?: number;
  example?: string;
};

export type CreateTermDTO = {
  term: Omit<Term, 'id'>;
};

export type UpdateTermDTO = {
  term: Partial<Pick<Term, 'phrase' | 'meaning'>>;
};
