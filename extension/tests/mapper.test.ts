import { describe, it, expect } from 'vitest';
import { heuristicMap, bestOption, partitionFields } from '@/core/mapper/heuristics';
import { normalizeResume } from '@/core/parser/normalize';
import type { FieldDescriptor, ResumeData } from '@/core/types';

// The mapper always receives a normalized resume at runtime (the service worker
// runs normalizeResume after parsing), so the test mirrors that.
const resume: ResumeData = normalizeResume({
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  phone: '(415) 555-0100',
  location: { city: 'London', country: 'United Kingdom' },
  links: { linkedin: 'https://linkedin.com/in/ada', github: 'https://github.com/ada' },
  skills: ['Python', 'python', 'Math', ' Analytics '],
  experience: [{ title: 'Engineer', company: 'Analytical Co', location: 'London, UK', endDate: 'Present' }],
  education: [{ school: 'Cambridge', degree: 'BSc', field: 'Mathematics' }],
});

function field(label: string, extra: Partial<FieldDescriptor> = {}): FieldDescriptor {
  return { fieldId: label, label, type: 'text', required: false, ...extra };
}

describe('heuristic mapping', () => {
  it('maps common label synonyms to resume values', () => {
    expect(heuristicMap(field('Given Name'), resume)?.value).toBe('Ada');
    expect(heuristicMap(field('Family Name'), resume)?.value).toBe('Lovelace');
    expect(heuristicMap(field('Email Address *'), resume)?.value).toBe('ada@example.com');
    expect(heuristicMap(field('LinkedIn URL'), resume)?.value).toBe('https://linkedin.com/in/ada');
    expect(heuristicMap(field('Current Employer'), resume)?.value).toBe('Analytical Co');
  });

  it('returns null for unknown / custom questions so AI handles them', () => {
    expect(heuristicMap(field('Why do you want to work here?'), resume)).toBeNull();
  });

  it('only accepts option fields when value matches an option', () => {
    const f = field('Country', { type: 'select', options: ['United States', 'United Kingdom'] });
    // resume country "United Kingdom" must snap to the matching dropdown option
    expect(heuristicMap(f, resume)?.value).toBe('United Kingdom');
  });

  it('partitions resolved vs unresolved fields', () => {
    const { resolved, unresolved } = partitionFields(
      [field('First Name'), field('Why us?')],
      resume
    );
    expect(resolved).toHaveLength(1);
    expect(unresolved).toHaveLength(1);
  });
});

describe('bestOption', () => {
  it('matches exact, case-insensitively', () => {
    expect(bestOption('yes', ['Yes', 'No'])).toBe('Yes');
  });
  it('falls back to contains', () => {
    expect(bestOption('United', ['United States', 'Canada'])).toBe('United States');
  });
});

describe('normalizeResume', () => {
  it('splits name, dedupes skills, flags current job', () => {
    const r = normalizeResume(resume);
    expect(r.firstName).toBe('Ada');
    expect(r.lastName).toBe('Lovelace');
    expect(r.skills).toEqual(['Python', 'Math', 'Analytics']); // deduped + trimmed
    expect(r.experience[0].current).toBe(true);
  });
});
