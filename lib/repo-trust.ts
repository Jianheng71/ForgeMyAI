import { RepoInfo } from './types';

/**
 * Exact full-name blacklist (owner/repo). Matching is exact, never a
 * substring: "react" contains "rea" but must never be blacklisted.
 */
const BLACKLISTED_REPOS = new Set(['morluto/rea']);

/** Phrase penalties (-30) for star-farming names. */
const SPAM_PHRASES = ['free stars', 'follow me', 'star for star'];

/** Known orgs that get the +10 trust bonus. */
const KNOWN_ORGS = new Set([
  'facebook',
  'vercel',
  'microsoft',
  'google',
  'pandas-dev',
  'scikit-learn',
  'freecodecamp',
  'tensorflow',
  'pytorch',
  'nodejs',
  'vuejs',
  'angular',
  'rust-lang',
  'golang',
  'kubernetes',
  'python',
  'pallets',
  'django',
  'rails',
  'llvm',
  'apache',
  'elastic',
  'hashicorp',
  'grafana',
  'jestjs',
  'storybookjs',
  'tailwindlabs',
]);

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
export const MIN_TRUST_SCORE = 50;

export function normalizeRepoName(name: string): string {
  return (name || '').toLowerCase().trim();
}

/** Exact blacklist match only. Never substring: "react" must survive. */
export function isBlacklistedRepoName(name: string): boolean {
  return BLACKLISTED_REPOS.has(normalizeRepoName(name));
}

/** True when the name carries a star-farming phrase (score penalty, not a hard reject). */
export function hasSpamPhrase(name: string): boolean {
  const n = normalizeRepoName(name);
  return SPAM_PHRASES.some((phrase) => n.includes(phrase));
}

export function repoOwner(name: string): string {
  return normalizeRepoName(name).split('/')[0] ?? '';
}

export function repoShortName(name: string): string {
  return normalizeRepoName(name).split('/').pop() ?? '';
}

/** GitHub reports "NOASSERTION" for unrecognized licenses - treat as missing. */
export function hasLicense(repo: RepoInfo): boolean {
  const license = (repo.license || '').trim();
  return Boolean(license) && license !== 'No license' && license.toUpperCase() !== 'NOASSERTION';
}

export function forkRatio(repo: RepoInfo): number {
  const forks = repo.forks ?? 0;
  if (!repo.stars) return forks > 0 ? 1 : 0;
  return forks / repo.stars;
}

export function isUpdatedRecently(repo: RepoInfo): boolean {
  const pushed = repo.pushedAt ? Date.parse(repo.pushedAt) : NaN;
  return Number.isFinite(pushed) && Date.now() - pushed <= ONE_YEAR_MS;
}

/**
 * "Classic - Finished, still trusted": an old repo that is clearly finished
 * and widely used. It loses the freshness bonus but keeps its trust.
 */
export function isClassicRepo(repo: RepoInfo): boolean {
  return (repo.stars ?? 0) > 30000 && (repo.forks ?? 0) > 5000 && !isUpdatedRecently(repo);
}

export interface TrustBreakdown {
  score: number;
  trusted: boolean;
  classic: boolean;
  stars: boolean;
  forkRatio: boolean;
  recent: boolean;
  readme: boolean;
  descriptionLicense: boolean;
  knownOrg: boolean;
  blacklist: boolean;
  spamPhrase: boolean;
}

/**
 * Trust score 0-100. Scoring, not hard rejection, so finished books and
 * unlicensed learning repos still pass:
 *   +30 stars > 50000
 *   +20 forks/stars > 0.05
 *   +15 updated in last 12 months (bonus only)
 *   +15 README > 2000 chars
 *   +10 description + license present (bonus only)
 *   +10 known org
 *   -50 exact blacklist name
 *   -30 star-farming phrase in name
 * Keep when score >= 50.
 */
export function trustScore(repo: RepoInfo, readmeChars = 0): number {
  const stars = repo.stars ?? 0;
  const forks = repo.forks ?? 0;
  const ratio = stars > 0 ? forks / stars : 0;
  let score = 0;
  if (stars > 50_000) score += 30;
  if (ratio > 0.05) score += 20;
  if (isUpdatedRecently(repo)) score += 15;
  if (readmeChars > 2000) score += 15;
  if (repo.description.trim() && hasLicense(repo)) score += 10;
  if (KNOWN_ORGS.has(repoOwner(repo.name))) score += 10;
  if (isBlacklistedRepoName(repo.name)) {
    // The blacklist always lands below the keep threshold, even at a perfect
    // base score (100 - 50 = 50 would otherwise pass).
    score = Math.min(score - 50, MIN_TRUST_SCORE - 1);
  }
  if (hasSpamPhrase(repo.name)) score -= 30;
  return Math.max(0, Math.min(100, score));
}

export function trustBreakdown(repo: RepoInfo, readmeChars = 0): TrustBreakdown {
  const stars = repo.stars ?? 0;
  const forks = repo.forks ?? 0;
  const ratio = stars > 0 ? forks / stars : 0;
  const blacklist = isBlacklistedRepoName(repo.name);
  const spamPhrase = hasSpamPhrase(repo.name);
  const score = trustScore(repo, readmeChars);
  return {
    score,
    trusted: score >= MIN_TRUST_SCORE,
    classic: isClassicRepo(repo),
    stars: stars > 50_000,
    forkRatio: ratio > 0.05,
    recent: isUpdatedRecently(repo),
    readme: readmeChars > 2000,
    descriptionLicense: Boolean(repo.description.trim()) && hasLicense(repo),
    knownOrg: KNOWN_ORGS.has(repoOwner(repo.name)),
    blacklist,
    spamPhrase,
  };
}

/** Human reason for a filtered (score < 50) repo. */
export function trustFailureReason(repo: RepoInfo, readmeChars = 0): string {
  const b = trustBreakdown(repo, readmeChars);
  if (b.blacklist) return `blacklisted name (-50), Trust Score ${b.score}`;
  if (b.spamPhrase) return `star-farming phrase (-30), Trust Score ${b.score}`;
  return `Trust Score ${b.score} < ${MIN_TRUST_SCORE}`;
}

/** Compact number for UI, e.g. 252530 -> "252k", 50834 -> "51k". */
export function formatCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (value >= 100_000) return `${Math.round(value / 1000)}k`;
  if (value >= 1000) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(value));
}

export const CLASSIC_LABEL = 'Classic - Finished, still trusted';
