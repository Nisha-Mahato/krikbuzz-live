import { z } from 'zod';

const nameRegex = /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u;
const emailSchema = z
  .string({ required_error: 'Email is required', invalid_type_error: 'Email must be a string' })
  .trim()
  .toLowerCase()
  .email('Enter a valid email address')
  .max(254);

const passwordSchema = z
  .string({ required_error: 'Password is required', invalid_type_error: 'Password must be a string' })
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters');

export const signupSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z
    .string({ required_error: 'Name is required', invalid_type_error: 'Name must be a string' })
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(50, 'Name must be at most 50 characters')
    .regex(nameRegex, 'Name can use letters, spaces, apostrophes, dots and hyphens')
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string({ required_error: 'Password is required' }).min(1, 'Password is required').max(200)
});

export const predictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(['0-5', '6-10', '11+'])
});

export const chatSchema = z.object({
  text: z
    .string({ required_error: 'Message text is required', invalid_type_error: 'Message text must be a string' })
    .trim()
    .min(1, 'Message cannot be empty')
    .max(280, 'Message must be at most 280 characters')
});

export const askSchema = z.object({
  question: z
    .string({ required_error: 'Question is required', invalid_type_error: 'Question must be a string' })
    .trim()
    .min(2, 'Ask a slightly longer question')
    .max(400, 'Question must be at most 400 characters')
});

export function parseSince(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const value = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) return null;
  return value;
}

export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Invalid request';
}

export function errorBody(error: string, code?: string): { error: string; code?: string } {
  return code ? { error, code } : { error };
}
