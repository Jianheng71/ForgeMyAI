import { RepoInfo } from './types';

/**
 * Names that signal star-farming rather than a real project. Matching is done
 * on whole name segments so real repos like "react" or "starlette" survive:
 * "microsoft/ML-For-Beginners" has the segment "for", not "follow".
 */
const BLACKLIST_SEGMENTS = new Set([
  'rea',
  'follow',
  'followers',
  'star',
  'stars',
  'sub',
  'subs',
]);

export function repoShortName(name: string): string {
  return (name || '').toLowerCase().trim().split('/').pop() ?? '';
}

export function isBlacklistedRepoName(name: string): boolean {
  const short = repoShortName(name);
  if (!short) return true;
  if (short === 'rea') return true;
  if (/free[\s-]*stars?/.test(short)) return true;
  const segments = short.split(/[-_.\s]+/).filter(Boolean);
  return segments.some((segment) => BLACKLIST_SEGMENTS.has(segment));
}

export function forkRatio(repo: RepoInfo): number {
  const forks = repo.forks ?? 0;
  if (!repo.stars) return forks > 0 ? 1 : 0;
  return forks / repo.stars;
}

/**
 * Requested PRO ranking: stars × forks ratio, not stars alone. A repo with
 * 496k stars and 100 forks scores far below react (252k stars, 50k forks).
 */
export function repoTrustScore(repo: RepoInfo): number {
  return repo.stars * forkRatio(repo);
}

/** Compact number for UI, e.g. 252530 -> "252k", 50834 -> "51k". */
export function formatCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (value >= 100_000) return `${Math.round(value / 1000)}k`;
  if (value >= 1000) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(value));
}
