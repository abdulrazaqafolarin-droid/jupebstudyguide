import { describe, expect, it } from 'vitest';
import { friendlyAIError, friendlyErrorMessage } from './user-facing-error';

describe('friendlyAIError', () => {
  it('never exposes provider or router details', () => {
    const raw = 'All AI providers failed (Gemini: 429 quota exhausted | Groq: 503 busy | nvidia: invalid api key)';
    const copy = friendlyAIError(raw);
    expect(copy).not.toMatch(/gemini|groq|nvidia|provider|quota|api key|429|503/i);
    expect(copy).toContain('breather');
  });

  it('keeps image failures actionable without naming the vision provider', () => {
    const copy = friendlyAIError('Image analysis unavailable: Gemini Vision could not process the attached image');
    expect(copy).toContain("couldn't read that image");
    expect(copy).not.toMatch(/gemini|vision provider/i);
  });

  it('handles auth and network failures', () => {
    expect(friendlyAIError('No authenticated session')).toContain('sign in');
    expect(friendlyAIError('TypeError: Failed to fetch')).toContain('connection');
  });

  it('keeps access and personal-limit messages actionable without internal values', () => {
    const trial = friendlyAIError(
      'Your JUPEB trial or subscription has ended. Activate this programme to continue using AI features.',
    );
    expect(trial).toContain('Activate it');
    expect(trial).not.toMatch(/JUPEB|subscription|trial/i);

    const limit = friendlyAIError('Daily AI limit reached (100 requests). Try again tomorrow.');
    expect(limit).toContain("today's tutor limit");
    expect(limit).not.toMatch(/100|request|quota/i);

    expect(friendlyAIError('Unsupported examination programme')).toBe(
      'Unsupported examination programme',
    );
  });

  it('falls back for unknown raw errors', () => {
    expect(friendlyAIError('No response body')).toBe("I couldn't answer that just now. Please try again.");
  });
});

describe('friendlyErrorMessage', () => {
  it('preserves short human messages', () => {
    expect(friendlyErrorMessage('Invalid activation code', 'Try again.')).toBe('Invalid activation code');
    expect(friendlyErrorMessage('That username is already taken', 'Try again.')).toBe('That already exists.');
  });

  it('replaces database and provider details', () => {
    const fallback = 'Could not save your changes.';
    expect(
      friendlyErrorMessage('new row violates row-level security policy for table "profiles"', fallback),
    ).toBe("You don't have permission to do that.");
    expect(
      friendlyErrorMessage('Failed to create textbook: relation "textbooks" does not exist', fallback),
    ).toBe(fallback);
    expect(
      friendlyErrorMessage('Gemini batch request failed: 500', fallback),
    ).toBe(fallback);
  });

  it('does not confuse an expired trial with an expired session', () => {
    expect(friendlyErrorMessage('Your trial has expired', 'Try again.')).toBe('Your trial has expired');
  });

  it('maps upload and session failures to calm copy', () => {
    expect(friendlyErrorMessage('File is too large', 'Could not upload.')).toContain('process that file');
    expect(friendlyErrorMessage('JWT expired', 'Could not save.')).toContain('session has expired');
  });
});
