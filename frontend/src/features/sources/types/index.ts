export type SourceTerm = {
  id: number;
  phrase: string;
  meaning: string | null;
  priority?: number;
  observedFrequency?: number | null;
  sourceId: number;
  learnt?: boolean;
  successCount?: number;
  lastReviewedAt?: string | null;
  learningThreshold?: number;
  learningSnapshot?: string;
};

export type PublicSource = {
  id: number;
  title: string;
  description?: string | null;
  userId: number;
  authorUsername?: string;
  termsCount?: number;
};

export type Source = PublicSource & Partial<SourceProgress> & {
  updatedAt?: string;
  terms?: SourceTerm[];
};

export type SourceDetails = PublicSource & Partial<SourceProgress> & Pick<Source, 'updatedAt'> & {
  termsCount: number;
  resetProgressSnapshot?: string;
};

export type SourceProgress = {
  termsCount: number;
  learntCount: number;
  unlearntCount: number;
  learningCount: number;
  newCount: number;
  untranslatedCount: number;
};

export type CreateSourceDTO = {
  source: {
    title: string;
    description?: string | null;
  };
};
