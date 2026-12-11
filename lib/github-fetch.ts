import { RepoInfo, RepoKnowledge } from './types';

const README_MAX_PER_REPO = 6000;
const EXAMPLE_MAX_PER_REPO = 2000;
const TOTAL_REPO_TEXT_MAX = 20000;

const README_FILENAMES = ['README.md', 'readme.md', 'README.rst'];
const README_LIMIT_BYTES = 120_000;

const EXAMPLE_FILES: Record<string, string> = {
  'facebook/react': 'packages/react/src/ReactHooks.js',
  'react/react': 'packages/react/src/ReactHooks.js',
  'pandas-dev/pandas': 'pandas/io/parsers/readers.py',
  'scikit-learn/scikit-learn': 'sklearn/linear_model/_base.py',
  'vercel/next.js': 'packages/next/src/client/components/image.tsx',
};

function uniqueBranches(repo: RepoInfo): string[] {
  return [...new Set([repo.defaultBranch, 'main', 'master'].filter((branch): branch is string => Boolean(branch)))];
}

async function fetchText(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'ForgeMyAI-v4-PRO' },
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return null;
    const text = await response.text();
    if (!text || /^\s*404:\s*Not Found\s*$/i.test(text)) return null;
    return text.slice(0, README_LIMIT_BYTES);
  } catch {
    return null;
  }
}

async function fetchReadme(repo: RepoInfo): Promise<{ text: string; path: string } | null> {
  for (const branch of uniqueBranches(repo)) {
    for (const filename of README_FILENAMES) {
      const url = `https://raw.githubusercontent.com/${repo.name}/${branch}/${filename}`;
      const text = await fetchText(url);
      if (text) return { text, path: filename };
    }
  }
  return null;
}

async function fetchExample(repo: RepoInfo): Promise<{ text: string; path: string } | null> {
  const path = EXAMPLE_FILES[repo.name.toLowerCase()];
  if (!path) return null;
  for (const branch of uniqueBranches(repo)) {
    const url = `https://raw.githubusercontent.com/${repo.name}/${branch}/${path}`;
    const text = await fetchText(url);
    if (text) return { text, path };
  }
  return null;
}

function repoBlock(repo: RepoInfo, readme: { text: string; path: string } | null, example: { text: string; path: string } | null): string {
  const parts = [
    `=== REPO: ${repo.name} (${repo.stars.toLocaleString('en-US')} stars) ===`,
    `URL: ${repo.html_url}`,
    `LICENSE: ${repo.license}`,
  ];
  if (readme) {
    parts.push(`README (${readme.path}):`, readme.text.slice(0, README_MAX_PER_REPO).trim());
  }
  if (example) {
    parts.push(`EXAMPLE FILE (${example.path}):`, example.text.slice(0, EXAMPLE_MAX_PER_REPO).trim());
  }
  return parts.join('\n');
}

/**
 * Pull README (main, then master, with lower-case fallback) for each selected
 * repo. README is capped at 6000 chars and one example file at 2000 chars per
 * repo. Total repo text is capped at 20000 chars.
 */
export async function fetchRepoKnowledge(repos: RepoInfo[]): Promise<RepoKnowledge> {
  const selected = repos.slice(0, 5);
  const blocks: string[] = [];
  const fetchedRepos: RepoInfo[] = [];
  // Give every selected repo a fair share so the 5th repo is not dropped by
  // the total cap. Each repo still respects the 8000-char per-repo limit.
  const perRepoBudget = selected.length
    ? Math.min(8000, Math.floor(TOTAL_REPO_TEXT_MAX / selected.length))
    : 0;

  for (const repo of selected) {
    const [readme, example] = await Promise.all([fetchReadme(repo), fetchExample(repo)]);
    if (!readme && !example) continue;
    const block = repoBlock(repo, readme, example);
    const clipped = block.slice(0, perRepoBudget);
    if (!clipped) continue;
    blocks.push(clipped);
    fetchedRepos.push(repo);
  }

  return {
    repos: fetchedRepos,
    repoText: blocks.join('\n\n').slice(0, TOTAL_REPO_TEXT_MAX),
  };
}

/** Parse untrusted client JSON into RepoInfo objects for server-side fetching. */
export function asRepoInfoList(value: unknown): RepoInfo[] {
  if (!Array.isArray(value)) return [];
  const repos: RepoInfo[] = [];
  for (const item of value.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim().slice(0, 120) : '';
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name)) continue;
    repos.push({
      name,
      stars: typeof record.stars === 'number' && Number.isFinite(record.stars) ? Math.max(0, record.stars) : 0,
      description: typeof record.description === 'string' ? record.description.slice(0, 320) : '',
      html_url: `https://github.com/${name}`,
      readme_url:
        typeof record.readme_url === 'string' && record.readme_url.startsWith('https://raw.githubusercontent.com/')
          ? record.readme_url
          : `https://raw.githubusercontent.com/${name}/main/README.md`,
      license: typeof record.license === 'string' ? record.license.slice(0, 80) : 'No license',
      defaultBranch: typeof record.defaultBranch === 'string' ? record.defaultBranch.slice(0, 80) : 'main',
    });
  }
  return repos;
}
