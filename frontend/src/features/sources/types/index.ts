export type SourceTerm = {
  id: number;
  phrase: string;
  meaning: string | null;
  automaticTranslation?: boolean;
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

export type PublicSource = {
  id: number;
  title: string;
  isPublic: boolean;
  userId: number;
  targetLanguage: string | null;
  authorUsername?: string;
  termsCount?: number;
};

type SourceSettings = {
  pushEnabled?: boolean;
  settingsRevision: number;
};

export type Source = PublicSource & SourceSettings & {
  terms?: SourceTerm[];
};

export type SourceDetails = PublicSource & Partial<SourceProgress & SourceSettings> & {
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
