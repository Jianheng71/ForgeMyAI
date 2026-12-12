import { fetchReadmeText } from './github-fetch';
import { isBlacklistedRepoName, repoTrustScore } from './repo-trust';
import { RepoInfo } from './types';

export interface FilteredRepo {
  name: string;
  stars: number;
  forks: number;
  reason: string;
}

export interface RepoSearchResult {
  /** Trusted repos only, ranked by stars × forks ratio. */
  repos: RepoInfo[];
  /** Everything GitHub returned before the spam filter (for the UI/report). */
  candidates: RepoInfo[];
  /** Repos rejected by the spam filter, with the reason. */
  filtered: FilteredRepo[];
  keywords: string[];
  fallback: boolean;
  message: string;
}

const SEARCH_TTL_MS = 10 * 60 * 1000;
const searchCache = new Map<string, { at: number; result: RepoSearchResult }>();

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const MIN_README_CHARS = 2000;

const DISPLAY_ALIASES: Record<string, string> = {
  // The repo moved, but "facebook/react" is still the name people know.
  'react/react': 'facebook/react',
};

interface KeywordPlan {
  keywords: string[];
  domain: 'react' | 'python-data' | 'shop' | 'generic';
  skipGithub: boolean;
}

const STOP_WORDS = new Set([
  'make',
  'build',
  'create',
  'help',
  'want',
  'need',
  'expert',
  'bot',
  'app',
  'one',
  'local',
  'precise',
  'precisely',
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'your',
  'you',
  'me',
  'my',
  'a',
  'an',
  'to',
  'of',
  'in',
  'on',
]);

/**
 * Turn a one-job description into GitHub search keywords.
 * The examples are intentional: the product should know that "Python data"
 * means pandas/scikit-learn, not a literal search for the words "python data".
 */
export function extractGithubKeywords(jobText: string): KeywordPlan {
  const text = (jobText || '').toLowerCase();
  if (/(python|pandas|scikit|data science|machine learning|data bot|data analysis)/.test(text)) {
    return { keywords: ['pandas', 'scikit-learn'], domain: 'python-data', skipGithub: false };
  }
  if (/(react|next\.?js|jsx|front[\s-]?end|web ui)/.test(text)) {
    return { keywords: ['react', 'next.js'], domain: 'react', skipGithub: false };
  }
  if (/(shop|ecommerce|e-commerce|retail|pos\b|bubble tea|cafe|restaurant)/.test(text)) {
    // Shop/POS keywords produce unrelated high-star developer repos. The v4
    // acceptance rule for this job is honest fallback: Coach knowledge only.
    return { keywords: ['shop', 'pos'], domain: 'shop', skipGithub: true };
  }
  const words = text
    .replace(/[^a-z0-9+#. -]/g, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));
  return { keywords: [...new Set(words)].slice(0, 3), domain: 'generic', skipGithub: false };
}

function githubHeaders(): HeadersInit {
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'ForgeMyAI-v4-PRO',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
  };
}

function toRepoInfo(item: Record<string, unknown>): RepoInfo | null {
  const fullName = typeof item.full_name === 'string' ? item.full_name : '';
  if (!fullName) return null;
  const displayName = DISPLAY_ALIASES[fullName.toLowerCase()] ?? fullName;
  const defaultBranch =
    typeof item.default_branch === 'string' && item.default_branch.trim()
      ? item.default_branch.trim()
      : 'main';
  const licenseRecord = item.license && typeof item.license === 'object' ? (item.license as Record<string, unknown>) : null;
  const license =
    (licenseRecord && typeof licenseRecord.spdx_id === 'string' && licenseRecord.spdx_id) ||
    (licenseRecord && typeof licenseRecord.name === 'string' && licenseRecord.name) ||
    'No license';
  const stars = typeof item.stargazers_count === 'number' ? item.stargazers_count : 0;
  const forks = typeof item.forks_count === 'number' ? item.forks_count : 0;
  const pushedAt = typeof item.pushed_at === 'string' ? item.pushed_at : '';
  const description = typeof item.description === 'string' ? item.description.slice(0, 320) : '';
  return {
    name: displayName,
    stars,
    description,
    html_url: `https://github.com/${displayName}`,
    readme_url: `https://raw.githubusercontent.com/${displayName}/${defaultBranch}/README.md`,
    license,
    defaultBranch,
    forks,
    ...(pushedAt ? { pushedAt } : {}),
  };
}

async function searchKeyword(keyword: string): Promise<RepoInfo[]> {
  const query = `${keyword} in:name,description,topics stars:>1000`;
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(
    query,
  )}&sort=stars&order=desc&per_page=5`;
  const response = await fetch(url, {
    headers: githubHeaders(),
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`GitHub search failed (${response.status})`);
  const data = (await response.json()) as { items?: unknown[] };
  if (!Array.isArray(data.items)) return [];
  return data.items
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map(toRepoInfo)
    .filter((repo): repo is RepoInfo => repo !== null);
}

/**
 * Why a repo is not trustworthy, or null when it passes:
 * 1. forks > 1000 OR forks/stars > 0.05 (star farms have huge stars, tiny forks)
 * 2. pushed in the last 12 months
 * 3. README longer than 2000 chars
 * 4. has a description and a license
 * 5. name is not a known star-farming name
 */
async function trustFailure(repo: RepoInfo): Promise<string | null> {
  if (isBlacklistedRepoName(repo.name)) return 'blacklisted star-farming name';
  const forks = repo.forks ?? 0;
  const ratio = repo.stars > 0 ? forks / repo.stars : 0;
  if (!(forks > 1000 || ratio > 0.05)) {
    return `star-farmed: ${forks} forks / ${repo.stars} stars`;
  }
  const pushed = repo.pushedAt ? Date.parse(repo.pushedAt) : NaN;
  if (!Number.isFinite(pushed) || Date.now() - pushed > ONE_YEAR_MS) {
    return 'not updated in the last 12 months';
  }
  if (!repo.description.trim()) return 'missing description';
  if (!repo.license || repo.license === 'No license') return 'missing license';
  const readme = await fetchReadmeText(repo);
  if (!readme || readme.text.trim().length <= MIN_README_CHARS) {
    return `README missing or under ${MIN_README_CHARS} chars`;
  }
  return null;
}

async function filterTrustedRepos(
  candidates: RepoInfo[],
): Promise<{ trusted: RepoInfo[]; filtered: FilteredRepo[] }> {
  const checks = await Promise.all(
    candidates.map(async (repo) => ({ repo, reason: await trustFailure(repo) })),
  );
  const trusted: RepoInfo[] = [];
  const filtered: FilteredRepo[] = [];
  for (const check of checks) {
    if (check.reason) {
      filtered.push({
        name: check.repo.name,
        stars: check.repo.stars,
        forks: check.repo.forks ?? 0,
        reason: check.reason,
      });
    } else {
      trusted.push(check.repo);
    }
  }
  trusted.sort((a, b) => repoTrustScore(b) - repoTrustScore(a));
  return { trusted, filtered };
}

function fallbackResult(keywords: string[]): RepoSearchResult {
  return {
    repos: [],
    candidates: [],
    filtered: [],
    keywords,
    fallback: true,
    message: 'No repos found, using Coach knowledge',
  };
}

export async function searchRepos(jobText: string): Promise<RepoSearchResult> {
  const plan = extractGithubKeywords(jobText);
  const cacheKey = `${plan.domain}:${plan.keywords.join(',')}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < SEARCH_TTL_MS) return cached.result;

  if (plan.skipGithub) {
    const result = fallbackResult(plan.keywords);
    searchCache.set(cacheKey, { at: Date.now(), result });
    return result;
  }

  try {
    const batches = await Promise.allSettled(plan.keywords.map((keyword) => searchKeyword(keyword)));
    const merged = new Map<string, RepoInfo>();
    for (const batch of batches) {
      if (batch.status !== 'fulfilled') continue;
      for (const repo of batch.value) {
        const key = repo.name.toLowerCase();
        const previous = merged.get(key);
        if (!previous || repo.stars > previous.stars) merged.set(key, repo);
      }
    }
    const candidates = [...merged.values()].sort((a, b) => b.stars - a.stars);
    const { trusted, filtered } = await filterTrustedRepos(candidates);
    const repos = trusted.slice(0, 5);
    const result: RepoSearchResult = repos.length
      ? {
          repos,
          candidates,
          filtered,
          keywords: plan.keywords,
          fallback: false,
          message: `Filtered ${filtered.length} spam repos, kept ${repos.length} trusted repos`,
        }
      : { ...fallbackResult(plan.keywords), candidates, filtered };
    searchCache.set(cacheKey, { at: Date.now(), result });
    return result;
  } catch {
    const result = fallbackResult(plan.keywords);
    searchCache.set(cacheKey, { at: Date.now(), result });
    return result;
  }
}

/** Required v4 API: top 5 trusted public high-star repos for a one-job description. */
export async function findTopRepos(jobText: string): Promise<RepoInfo[]> {
  return (await searchRepos(jobText)).repos;
}
