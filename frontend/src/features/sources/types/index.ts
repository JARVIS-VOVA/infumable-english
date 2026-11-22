export type SourceTerm = {
  id: number;
  phrase: string;
  meaning: string | null;
  priority?: number;
  observedFrequency?: number | null;
  sourceId: number;
  learnt?: boolean;
  contentVersion?: number;
  learningScore?: number;
  learningThreshold?: number;
  nextReviewAt?: string | null;
  learningSnapshot?: string;
};

export type Source = {
  id: number;
  title: string;
  isPublic: boolean;
  userId: number;
  targetLanguage: string | null;
  pushEnabled?: boolean;
  settingsRevision: number;
  authorUsername?: string;
  termsCount?: number;
  terms?: SourceTerm[];
};

export type SourceDetails = Source & Partial<SourceProgress> & {
  termsCount: number;
  resetProgressSnapshot?: string;
};

export type SourceProgress = {
  termsCount: number;
  learntCount: number;
  unlearntCount: number;
  learningCount: number;
  newCount: number;
  reviewTodayCount: number;
  untranslatedCount: number;
};

export type CreateSourceDTO = {
  source: {
    title: string;
    isPublic?: boolean;
  };
};
