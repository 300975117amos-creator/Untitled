export const MODELS = {
  haiku: "claude-haiku-4-5-20251001",
  sonnet: "claude-sonnet-4-6",
  opus: "claude-opus-4-7",
} as const;

export type ModelKey = keyof typeof MODELS;

export type UserState = "anonymous" | "crisis" | "hunt" | "landed" | "lapsed";

export type ClassifierTags = {
  emotional_intensity: "high" | "low";
  is_distress_signal: boolean;
  is_routine_task: boolean;
  is_job_landed_signal: boolean;
};

export function pickModel(
  state: UserState,
  tags: ClassifierTags
): { id: string; key: ModelKey } {
  if (tags.is_distress_signal) return { id: MODELS.sonnet, key: "sonnet" };
  if (tags.emotional_intensity === "high") return { id: MODELS.sonnet, key: "sonnet" };
  if (tags.is_routine_task) return { id: MODELS.haiku, key: "haiku" };
  if (state === "hunt") return { id: MODELS.haiku, key: "haiku" };
  return { id: MODELS.sonnet, key: "sonnet" };
}
