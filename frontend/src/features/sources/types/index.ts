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
  authorUsername?: string;
  termsCount?: number;
  terms?: SourceTerm[];
};

export type SourceDetails = Source & {
  termsCount: number;
  learntCount?: number;
  unlearntCount?: number;
  learningCount?: number;
  newCount?: number;
  reviewTodayCount?: number;
  resetProgressSnapshot?: string;
};

export type SourceProgress = {
  termsCount: number;
  learntCount: number;
  unlearntCount: number;
  learningCount: number;
  newCount: number;
  reviewTodayCount: number;
};

export type CreateSourceDTO = {
  source: {
    title: string;
    isPublic?: boolean;
  };
};
