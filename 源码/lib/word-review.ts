import {z} from 'zod/v3';
import {favoriteSchema} from './favorite-types';

export const reviewIntervals = [1, 3, 7, 15, 30, 60, 120] as const;
export const reviewRatingSchema = z.enum(['again', 'hard', 'good']);
export type ReviewRating = z.infer<typeof reviewRatingSchema>;
export const wordReviewStateSchema = z.object({
  version: z.number().int().min(0), stage: z.number().int().min(0).max(reviewIntervals.length),
  intervalDays: z.number().int().min(0).max(120), dueAt: z.number().int().min(0),
  lastReviewedAt: z.number().int().min(0).nullable(), lapses: z.number().int().min(0),
}).strict();
export type WordReviewState = z.infer<typeof wordReviewStateSchema>;
export const wordReviewItemSchema = z.object({favorite: favoriteSchema, review: wordReviewStateSchema}).strict();
export type WordReviewItem = z.infer<typeof wordReviewItemSchema>;
export const reviewInputSchema = z.object({
  favoriteId: z.string().min(1).max(100), rating: reviewRatingSchema,
  expectedVersion: z.number().int().min(0), eventId: z.string().uuid(),
}).strict();
export type ReviewInput = z.infer<typeof reviewInputSchema>;
export function initialWordReview(): WordReviewState {
  return {version: 0, stage: 0, intervalDays: 0, dueAt: 0, lastReviewedAt: null, lapses: 0};
}
// An explicit, adjustable schedule inspired by contextual recall and spaced
// practice. These are Transight's intervals, not another app's private model.
export function scheduleWordReview(previous: WordReviewState, rating: ReviewRating, now: number): WordReviewState {
  const stage = rating === 'again' ? 0 : rating === 'good' ? Math.min(reviewIntervals.length, previous.stage + 1) : Math.max(1, previous.stage);
  const intervalDays = rating === 'again' ? 0 : rating === 'hard' ? Math.max(1, Math.ceil(previous.intervalDays / 2)) : reviewIntervals[stage - 1];
  return {version: previous.version + 1, stage, intervalDays,
    dueAt: now + (rating === 'again' ? 10 * 60 * 1000 : intervalDays * 24 * 60 * 60 * 1000),
    lastReviewedAt: now, lapses: previous.lapses + (rating === 'again' ? 1 : 0)};
}
export function reviewDelay(state: WordReviewState): string {
  return state.intervalDays === 0 ? '本轮再练' : state.intervalDays === 1 ? '1 天后' : `${state.intervalDays} 天后`;
}
