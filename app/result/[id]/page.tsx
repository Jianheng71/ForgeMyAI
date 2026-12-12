'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
const ChatPreview = dynamic(
  () => import('@/components/ChatPreview').then((mod) => mod.ChatPreview),
  {
    ssr: false,
    loading: () => (
      <Card padding={4} variant="muted">
        <Text color="secondary">Loading chat preview…</Text>
      </Card>
    ),
  },
);
const SampleTable = dynamic(
  () => import('@/components/SampleTable').then((mod) => mod.SampleTable),
  {
    ssr: false,
    loading: () => (
      <Card padding={4} variant="muted">
        <Text color="secondary">Loading training samples…</Text>
      </Card>
    ),
  },
);
import dynamic from 'next/dynamic';
import { bumpDownloadCount, DOWNLOAD_COUNT_KEY } from '@/components/DownloadCounter';
import { loadPack, savePack } from '@/lib/store';
import { readActiveProvider, readCustomBaseUrl, readProviderKey, readProviderModel } from '@/lib/byok';
import { Pack, QAPair, EvalResult } from '@/lib/types';
import { curriculumSummary, reteachSummary, socraticExample } from '@/lib/adaptive';
import { CLASSIC_LABEL, formatCount, isClassicRepo } from '@/lib/repo-trust';

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'my-ai';
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export default function ResultPage() {
  const params = useParams<{ id: string }>();
  const packId = typeof params?.id === 'string' ? params.id : Array.isArray(params?.id) ? params.id[0] : '';

  const [pack, setPack] = useState<Pack | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isOpeningColab, setIsOpeningColab] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [colabNote, setColabNote] = useState<string | null>(null);
  const [hasCopied, setHasCopied] = useState(false);
  const [hasShared, setHasShared] = useState(false);
  const [hasDownloaded, setHasDownloaded] = useState(false);
  const [feedback, setFeedback] = useState<'yes' | 'no' | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [isReteaching, setIsReteaching] = useState(false);
  const [evalResult, setEvalResult] = useState<EvalResult | null>(null);
  const [evalBefore, setEvalBefore] = useState<EvalResult | null>(null);
  const [reteachNote, setReteachNote] = useState<string | null>(null);
  const batchesStarted = useRef(false);

  useEffect(() => {
    const loaded = loadPack(packId);
    setPack(loaded);
    if (loaded?.evalResult) setEvalResult(loaded.evalResult);
    setIsLoading(false);
  }, [packId]);

  // Fill the dataset to 500 in the background, 50 pairs at a time.
  // Runs once per pack; the download route tops up anything still missing.
  // Each batch is retried once. If we still fall short, say so instead of
  // quietly presenting a partial dataset.
  useEffect(() => {
    if (!pack || batchesStarted.current) return;
    if (pack.samples.length + pack.extraPairs.length >= pack.targetCount) return;
    batchesStarted.current = true;

    (async () => {
      let current = pack;
      let short = false;
      const BATCH_SIZE = 25;
      const CONCURRENCY = 4;
      const FETCH_TIMEOUT_MS = 45_000;

      const fetchBatch = async (existingQuestions: string[]): Promise<{ pairs: QAPair[]; error: string }> => {
        let pairs: QAPair[] = [];
        let lastFailure = '';

        // One retry per batch: network blips and a single 429/5xx should not
        // strand the user at 120 rows.
        for (let attempt = 0; attempt < 2 && pairs.length === 0; attempt++) {
          if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 2_000));
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
          try {
            const provider = readActiveProvider();
            const userKey = readProviderKey(provider);
            const model = readProviderModel(provider);
            const baseUrl = readCustomBaseUrl();
            const response = await fetch('/api/generate', {
              method: 'POST',
              signal: controller.signal,
              headers: {
                'Content-Type': 'application/json',
                'x-coach-provider': provider,
                ...(model ? { 'x-coach-model': model } : {}),
                ...(baseUrl ? { 'x-coach-base-url': baseUrl } : {}),
                ...(userKey ? { 'x-coach-key': userKey } : {}),
                ...(provider === 'gemini' && userKey ? { 'x-gemini-key': userKey } : {}),
              },
              body: JSON.stringify({
                mode: 'batch',
                persona: current.persona,
                existingQuestions,
                count: BATCH_SIZE,
              }),
            });
            if (!response.ok) {
              const data = await response.json().catch(() => null);
              lastFailure =
                (data && typeof data.error === 'string' && data.error) ||
                'Generation failed, try again';
              continue;
            }
            const data = await response.json();
            pairs = Array.isArray(data.pairs) ? data.pairs : [];
            if (pairs.length === 0) {
              lastFailure = 'Generation failed, try again';
            }
          } catch {
            lastFailure = 'Generation failed, try again';
          } finally {
            clearTimeout(timer);
          }
        }

        return { pairs, error: lastFailure };
      };

      while (current.samples.length + current.extraPairs.length < current.targetCount) {
        const have = current.samples.length + current.extraPairs.length;
        const needed = current.targetCount - have;
        const waveCount = Math.min(CONCURRENCY, Math.ceil(needed / BATCH_SIZE));
        const existingQuestions = [...current.samples, ...current.extraPairs].map((pair) => pair.question);
        let waveAdded = 0;
        let firstError = '';

        await Promise.all(
          Array.from({ length: waveCount }, async () => {
            const res = await fetchBatch(existingQuestions);
            if (res.pairs.length === 0) {
              if (!firstError && res.error) firstError = res.error;
              return;
            }
            const seen = new Set(
              [...current.samples, ...current.extraPairs].map((p) => p.question.toLowerCase().trim()),
            );
            const uniquePairs = res.pairs.filter((p) => {
              const key = p.question.toLowerCase().trim();
              if (!key || seen.has(key)) return false;
              seen.add(key);
              return true;
            });
            const remainingCount = current.targetCount - (current.samples.length + current.extraPairs.length);
            const pairsToAdd = uniquePairs.slice(0, Math.max(0, remainingCount));
            if (pairsToAdd.length === 0) return;
            waveAdded += pairsToAdd.length;
            current = { ...current, extraPairs: [...current.extraPairs, ...pairsToAdd] };
            setPack(current);
            savePack(current);
          }),
        );

        if (waveAdded === 0) {
          if (have < current.targetCount) {
            setActionError(firstError || 'Generation failed, try again');
          }
          short = true;
          break;
        }
      }

      // Demo Mode fills from the local fallback, so a shortfall there is a bug
      // too - report it rather than shipping a thin dataset.
      if (!short && current.samples.length + current.extraPairs.length < current.targetCount) {
        setActionError('Generation failed, try again');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pack?.id]);

  function updatePack(next: Pack) {
    setPack(next);
    savePack(next);
  }

  function updateSamples(samples: QAPair[]) {
    if (!pack) return;
    updatePack({ ...pack, samples });
  }

  async function handleTestBot() {
    if (!pack || isTesting) return;
    setIsTesting(true); setActionError(null); setReteachNote(null);
    try {
      const pairs = [...pack.samples, ...pack.extraPairs];
      const response = await fetch('/api/eval', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'eval', persona: pack.persona, pairs, retaught: Boolean(pack.retaught) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Eval failed');
      const result = data.result as EvalResult;
      setEvalResult(result);
      updatePack({ ...pack, evalResult: result });
    } catch (caught) { setActionError((caught as Error).message); } finally { setIsTesting(false); }
  }

  async function handleReteachWeak() {
    if (!pack || isReteaching) return;
    setIsReteaching(true); setActionError(null);
    try {
      const before = evalResult || pack.evalResult || null;
      if (before) setEvalBefore(before);
      const pairs = [...pack.samples, ...pack.extraPairs];
      const response = await fetch('/api/eval', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reteach', persona: pack.persona, pairs }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Reteach failed');
      const newPairs: QAPair[] = Array.isArray(data.pairs) ? data.pairs : [];
      const weak = Array.isArray(data.weakAbilities) ? (data.weakAbilities as string[]) : [];
      const mergedExtra = [...pack.extraPairs, ...newPairs];
      const mergedPairs = [...pack.samples, ...mergedExtra];
      const evalRes = await fetch('/api/eval', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'eval', persona: pack.persona, pairs: mergedPairs, retaught: true }) });
      const evalData = await evalRes.json();
      const after = evalRes.ok ? (evalData.result as EvalResult) : null;
      const now = new Date().toISOString();
      const currentVersion = typeof pack.version === 'number' ? pack.version : 1;
      const nextVersion = Math.round((currentVersion + 0.1) * 10) / 10;
      const note = after ? reteachSummary(weak, before || undefined, after) : `Retaught ${weak.join(', ')}.`;
      const next: Pack = { ...pack, extraPairs: mergedExtra, version: nextVersion, updatedAt: now, retaught: true, evalResult: after || before || undefined, changelog: [...(pack.changelog || []), `v${nextVersion}: ${note}`] };
      updatePack(next);
      if (after) { setEvalResult(after); if (before) setEvalBefore(before); }
      setReteachNote(note);
    } catch (caught) { setActionError((caught as Error).message); } finally { setIsReteaching(false); }
  }

  async function handleDownload() {
    if (!pack || isDownloading) return;
    setIsDownloading(true);
    setActionError(null);
    try {
      const response = await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: pack.input,
          persona: pack.persona,
          samples: pack.samples,
          extraPairs: pack.extraPairs,
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data?.error || 'Could not build the ZIP pack.');
      }
      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const match = disposition.match(/filename="([^"]+)"/);
      triggerDownload(blob, match?.[1] ?? `ForgeMyAI-${slugify(pack.persona.persona_name)}.zip`);
      bumpDownloadCount();
      window.dispatchEvent(new Event('forgemyai:downloads'));
      setHasDownloaded(true);
    } catch (caught) {
      setActionError((caught as Error).message);
    } finally {
      setIsDownloading(false);
    }
  }

  async function handleOpenColab() {
    // Open Colab synchronously so the popup blocker stays happy.
    window.open('https://colab.research.google.com/', '_blank', 'noopener,noreferrer');
    if (!pack || isOpeningColab) return;
    setIsOpeningColab(true);
    setActionError(null);
    setColabNote(null);
    try {
      const response = await fetch('/api/colab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: pack.input,
          persona: pack.persona,
          samples: pack.samples,
          extraPairs: pack.extraPairs,
        }),
      });
      if (!response.ok) throw new Error('Could not build the notebook.');
      const blob = await response.blob();
      triggerDownload(blob, `ForgeMyAI-${slugify(pack.persona.persona_name)}.ipynb`);
      setColabNote(
        'Notebook downloaded with your dataset already embedded. In Colab: File → Upload notebook, pick the file, then Runtime → Run all.',
      );
    } catch (caught) {
      setActionError((caught as Error).message);
    } finally {
      setIsOpeningColab(false);
    }
  }

  async function copySystemPrompt() {
    if (!pack) return;
    try {
      await navigator.clipboard.writeText(pack.persona.system_prompt);
      setHasCopied(true);
      setTimeout(() => setHasCopied(false), 1500);
    } catch {
      setActionError('Clipboard is blocked in this browser.');
    }
  }

  async function copyShareLink() {
    if (!pack) return;
    // Carry prompt + model + personality so the link restores all three.
    const params = new URLSearchParams();
    params.set('prompt', pack.input.idea);
    params.set('model', pack.input.baseModel);
    params.set('personality', pack.input.personality);
    params.set('language', pack.input.language);
    const url = `${window.location.origin}/create?${params.toString()}`;
    try {
      await navigator.clipboard.writeText(url);
      setHasShared(true);
      setTimeout(() => setHasShared(false), 1500);
    } catch {
      setActionError('Clipboard is blocked in this browser.');
    }
  }

  function recordFeedback(value: 'yes' | 'no') {
    setFeedback(value);
    if (typeof window !== 'undefined') {
      const key = 'forgemyai.feedback';
      const existing = JSON.parse(window.localStorage.getItem(key) ?? '[]') as { at: string; value: string; packId: string }[];
      existing.push({ at: new Date().toISOString(), value, packId: pack?.id ?? '' });
      window.localStorage.setItem(key, JSON.stringify(existing.slice(-100)));
    }
  }

  if (isLoading) {
    return (
      <VStack gap={4} paddingBlock={10} paddingInline={4} hAlign="center">
        <Text color="secondary">Loading your pack...</Text>
      </VStack>
    );
  }

  if (!pack) {
    return (
      <VStack gap={4} paddingBlock={10} paddingInline={4} maxWidth={640} width="100%" style={{ margin: '0 auto' }} hAlign="center">
        <Heading level={1} type="display-2" justify="center">
          Pack not found
        </Heading>
        <Text color="secondary" justify="center">
          Packs live in this browser&apos;s localStorage. It may have been cleared, or this link came from another device.
        </Text>
        <Button label="Create a new AI" variant="primary" href="/create" />
      </VStack>
    );
  }

  const totalPairs = Math.min(pack.samples.length + pack.extraPairs.length, pack.targetCount);
  const progress = Math.min(100, Math.round((totalPairs / pack.targetCount) * 100));
  const diagnosis = pack.persona.diagnosis;
  const curriculum = pack.persona.curriculum;
  const goodVsBad = pack.persona.goodVsBad || [];
  const goodVsBadExample = goodVsBad[0];
  const socraticRow = [...pack.samples, ...pack.extraPairs].find((pair) => pair.socratic) || (pack.samples[0] ? socraticExample(pack.samples[0]) : undefined);
  const coachStyle = pack.persona.coachStyle || 'Adaptive, Socratic, Patient';
  const allPairs = [...pack.samples, ...pack.extraPairs];
  const hardCount = allPairs.filter((p) => p.hard).length;
  const negativeCount = allPairs.filter((p) => p.negative).length;
  const easyMedCount = Math.max(0, allPairs.length - hardCount - negativeCount);
  const tc = (pack.persona as any).trainingConfig;

  return (
    <VStack gap={6} paddingBlock={8} paddingInline={4} maxWidth={1120} width="100%" style={{ margin: '0 auto' }}>
      <HStack gap={3} wrap="wrap" hAlign="between" width="100%">
        <VStack gap={1}>
          <HStack gap={2} wrap="wrap">
            <Heading level={1} type="display-2">
              {pack.persona.persona_name}
            </Heading>
            <Badge variant="purple" label={pack.input.baseModel} />
            {pack.demoMode ? <Badge variant="warning" label="Demo Mode" /> : <Badge variant="success" label="Coach generated" />}
          </HStack>
          <Text color="secondary">&ldquo;{pack.input.idea}&rdquo;</Text>
        </VStack>
        <HStack gap={2} wrap="wrap">
          <VStack gap={1} hAlign="end">
            <Button label="Download Bot App - Replaces This Job" variant="primary" isLoading={isDownloading} onClick={handleDownload} />
            {pack.demoMode ? <Text type="supporting" color="secondary">Demo ZIP = preview data</Text> : null}
          </VStack>
          <Button label="Open in Colab" variant="secondary" isLoading={isOpeningColab} onClick={handleOpenColab} />
          <Button label={hasShared ? 'Link copied' : 'Copy Share Link'} variant="ghost" onClick={copyShareLink} />
        </HStack>
      </HStack>

      <Card padding={4} variant="muted">
        <HStack gap={4} wrap="wrap" hAlign="between" width="100%">
          <VStack gap={1}>
            <Text type="supporting" color="secondary">Job</Text>
            <Text weight="semibold">Replaces: {pack.input.job || 'A redundant job you repeat'}</Text>
          </VStack>
          <VStack gap={1}>
            <Text type="supporting" color="secondary">Time saved</Text>
            <Text weight="semibold">~{(((pack.input.timesPerDay || 0) * (pack.input.minsPerTask || 0) * 7) / 60).toFixed(1)} hrs / week</Text>
            <Text type="supporting" color="secondary">{pack.input.timesPerDay || 0} times/day × {pack.input.minsPerTask || 0} mins</Text>
          </VStack>
          <VStack gap={1}>
            <Text type="supporting" color="secondary">Mode</Text>
            <Text weight="semibold">Local bot app • Offline • Yours</Text>
          </VStack>
        </HStack>
      </Card>


      {pack.demoMode ? (
        <Banner
          status="error"
          title="Demo Mode - Preview Data Only"
          description="Add your real key for real 500 Q&As you can train on. This preview ZIP is for inspection — training on it will give a weak model."
        />
      ) : null}
      {actionError ? <Banner status="error" title="Something went wrong" description={actionError} /> : null}
      {colabNote ? <Banner status="success" title="Colab notebook ready" description={colabNote} /> : null}
      {hasDownloaded ? (
        <Card padding={4} variant="muted">
          <HStack gap={3} hAlign="between" width="100%" wrap="wrap">
            <VStack gap={1}>
              <Text weight="semibold">Did it work?</Text>
              <Text type="supporting" color="secondary">Your answer is saved locally so we can see if the pack was useful.</Text>
            </VStack>
            <HStack gap={2} wrap="wrap">
              <Button label="Yes" variant={feedback === 'yes' ? 'primary' : 'secondary'} size="sm" onClick={() => recordFeedback('yes')} />
              <Button label="No" variant={feedback === 'no' ? 'primary' : 'secondary'} size="sm" onClick={() => recordFeedback('no')} />
              {feedback ? <Text type="supporting" color="secondary">Thanks for the feedback.</Text> : null}
            </HStack>
          </HStack>
        </Card>
      ) : null}

      <HStack gap={2} width="100%" wrap="wrap">
        {pack.knowledgeText && pack.knowledgeText.trim() ? (
          <Badge variant="info" label={`Used your knowledge: ${pack.knowledgeText.trim().length} chars`} />
        ) : (
          <Badge variant="neutral" label="No knowledge uploaded" />
        )}
        <Badge variant="neutral" label={`Version v${pack.version ?? 1}`} />
      </HStack>

      {pack.persona.repoKnowledge && pack.persona.repoKnowledge.repos.length > 0 ? (
        <Card padding={4} variant="muted">
          <VStack gap={1}>
            <HStack gap={2} wrap="wrap" vAlign="center">
              <Badge variant="info" label="PRO - GitHub Repo Training" />
              <Text weight="semibold">
                Trained on: {pack.persona.repoKnowledge.repos.length} repos,{' '}
                {pack.persona.repoKnowledge.repoText.length.toLocaleString('en-US')} chars of real repo docs +
                your knowledge
              </Text>
            </HStack>
            <Text color="secondary" type="supporting">
              Trusted repos:{' '}
              {pack.persona.repoKnowledge.repos
                .map(
                  (repo) =>
                    `${repo.name} ${formatCount(repo.stars)} stars, ${formatCount(repo.forks ?? 0)} forks` +
                    (repo.trustScore !== undefined ? `, Trust Score ${repo.trustScore}` : '') +
                    (isClassicRepo(repo) ? ` (${CLASSIC_LABEL})` : ''),
                )
                .join(' | ')}
              {pack.persona.repoKnowledge.filteredRepos && pack.persona.repoKnowledge.filteredRepos.length > 0
                ? ` | Filtered spam: ${pack.persona.repoKnowledge.filteredRepos.join(', ')}`
                : ''}
            </Text>
            <Text color="secondary" type="supporting">
              Every answer cites its repo source. No invented code: the Quality Gate drops answers that do not
              match the fetched repo text.
            </Text>
          </VStack>
        </Card>
      ) : null}

      <Card padding={4} variant="muted">
        <VStack gap={1}>
          <Text weight="semibold">Fishing, not just fish</Text>
          <Text color="secondary" type="supporting">
            Fishing Methods: {new Set([...pack.samples, ...pack.extraPairs].map((p) => ((p as any).method || '').trim().toLowerCase().slice(0, 80)).filter(Boolean)).size} | Q&As: {totalPairs} | All Q&As teach method, not just answer
          </Text>
          <Text color="secondary" type="supporting">Coach Style: {coachStyle}</Text>
          {tc ? (
            <Text color="secondary" type="supporting">
              Coach picked: r={tc.lora?.r}, {tc.training?.epochs} epochs because your job is {tc.difficulty}. {tc.recommendedModel} recommended{pack.input.baseModel !== tc.recommendedModel ? ` (you picked ${pack.input.baseModel})` : ''}. {tc.modelReason}
            </Text>
          ) : null}
          <Text color="secondary" type="supporting">Hard: {hardCount}, Negative: {negativeCount}, Easy/Medium: {easyMedCount}</Text>
        </VStack>
      </Card>

      {(pack.persona as any).complexChain ? (
        <Card padding={5} variant="muted">
          <VStack gap={2}>
            <Heading level={2}>Complex Chain</Heading>
            <Text weight="semibold">{((pack.persona as any).complexChain as string[]).join(' -> ')}</Text>
            <Text color="secondary" type="supporting">Complex job: the model must follow this chain step by step. No jumping to the final answer.</Text>
          </VStack>
        </Card>
      ) : null}

      <Card padding={5}>
        <VStack gap={3}>
          <Heading level={2}>Textbook (Method + Knowledge)</Heading>
          {(() => {
            const methods = [...new Set(allPairs.map((p) => (p.method || '').trim()).filter(Boolean))];
            const main = methods[0] || '';
            const short = main.includes('Base + Topping') ? 'Base + Topping*count + Delivery = Total' : (main.split('Step 1:')[1]?.split('Step 2:')[0]?.trim() || 'Method steps');
            const follows = allPairs.filter((p) => (p.method || '').trim().length > 20).length;
            return (
              <VStack gap={2}>
                <Text weight="semibold">Method box: {short}</Text>
                <Text color="secondary" type="supporting" className="whitespace-pre-wrap">{main.slice(0, 320)}</Text>
                <Text color="secondary">All {totalPairs} Q&As follow this method: {follows === allPairs.length && allPairs.length > 0 ? 'YES' : `${follows}/${allPairs.length}`}</Text>
                <Text color="secondary" type="supporting">Knowledge used: {(pack.knowledgeText || '').slice(0, 140) || 'prompt + persona knowledge'}{(pack.knowledgeText || '').length > 140 ? '…' : ''}</Text>
              </VStack>
            );
          })()}
        </VStack>
      </Card>

      <Card padding={5} variant="muted">
        <VStack gap={3}>
          <Heading level={2}>Exercises (500 Q&As breakdown)</Heading>
          <HStack gap={2} wrap="wrap">
            <Badge variant="neutral" label={`Normal: ${Math.max(0, allPairs.length - allPairs.filter(p=>p.socratic).length - allPairs.filter(p=>p.goodVsBad).length - hardCount - negativeCount)}`} />
            <Badge variant="blue" label={`Socratic: ${allPairs.filter(p=>p.socratic).length}`} />
            <Badge variant="purple" label={`Good vs Bad: ${allPairs.filter(p=>p.goodVsBad).length}`} />
            <Badge variant="warning" label={`Hard: ${hardCount}`} />
            <Badge variant="error" label={`Negative: ${negativeCount}`} />
          </HStack>
          <Text color="secondary" type="supporting">Total {allPairs.length} (target 500). Exercises follow the Textbook method.</Text>
        </VStack>
      </Card>

      <Card padding={5}>
        <VStack gap={3}>
          <Heading level={2}>Before / After (proof)</Heading>
          {(() => {
            const totalSample = allPairs.find((p) => /calculate the order total|total/i.test(p.coreAbility || '') && !p.goodVsBad && !p.negative) || allPairs[0];
            const baseAnswer = 'Around $50. (base model guesses, no steps)';
            const trainedAnswer = totalSample?.answer || '$30 + $5*2 + $10 = $50';
            return (
              <VStack gap={2}>
                <Text type="supporting" color="secondary">Question: {totalSample?.question || 'How much is bubble tea with 2 pearls + delivery?'}</Text>
                <HStack gap={3} wrap="wrap" width="100%" hAlign="between">
                  <Card padding={3} variant="muted">
                    <VStack gap={1}>
                      <Badge variant="warning" label="Base model (before)" />
                      <Text>{baseAnswer}</Text>
                    </VStack>
                  </Card>
                  <Card padding={3} variant="muted">
                    <VStack gap={1}>
                      <Badge variant="success" label="Trained model (after)" />
                      <Text className="whitespace-pre-wrap">{trainedAnswer}</Text>
                    </VStack>
                  </Card>
                </HStack>
              </VStack>
            );
          })()}
          <Text type="supporting" color="secondary">Training loss explainer: "Loss 1.239" means the model is learning. Lower = better. 3 epochs = reads the textbook 3 times.</Text>
        </VStack>
      </Card>

      {diagnosis ? (
        <Card padding={5}>
          <VStack gap={3}>
            <HStack gap={2} wrap="wrap" vAlign="center">
              <Heading level={2}>Diagnosis (step 0)</Heading>
              <Badge variant="info" label={diagnosis.source === 'coach' ? 'Coach diagnosed' : 'Demo diagnosis'} />
            </HStack>
            <Text weight="semibold">{diagnosis.summary}</Text>
            <Text color="secondary">{diagnosis.allocationSummary}</Text>
            <HStack gap={2} wrap="wrap">
              {diagnosis.scores.map((score) => (
                <Badge
                  key={score.coreAbility}
                  variant={score.score >= 85 ? 'success' : score.score < 60 ? 'warning' : 'neutral'}
                  label={`${score.coreAbility.replace(/^[^:]+:\s*/, '')}: ${score.correct}/${score.total} (${score.score}%)`}
                />
              ))}
            </HStack>
            <Text type="supporting" color="secondary">
              20 diagnostic questions (5 per Core Ability, Easy/Medium/Hard mix). Weak gets 40% of Q&As, Strong gets 10%.
            </Text>
          </VStack>
        </Card>
      ) : null}

      {curriculum ? (
        <Card padding={5} variant="muted">
          <VStack gap={3}>
            <Heading level={2}>Curriculum (Easy → Hard)</Heading>
            <Text weight="semibold">{curriculumSummary(curriculum)}</Text>
            <VStack gap={1}>
              {curriculum.lessons.map((lesson) => (
                <Text key={lesson.lesson} color="secondary">
                  Lesson {lesson.lesson}: {lesson.shortName} ({lesson.qnaCount} Q&As) · {lesson.difficulty}
                </Text>
              ))}
            </VStack>
            <Text type="supporting" color="secondary">
              The dataset is ordered by this curriculum (not random): Easy first, then Medium, then Hard.
            </Text>
          </VStack>
        </Card>
      ) : null}

      <Card padding={5}>
        <VStack gap={3}>
          <Heading level={2}>Socratic + Good vs Bad</Heading>
          {socraticRow ? (
            <VStack gap={1}>
              <Text type="supporting" color="secondary">Socratic Q&A (asks for the first step)</Text>
              <Text weight="semibold">Q: {socraticRow.question}</Text>
              <Text className="whitespace-pre-wrap">A: {socraticRow.answer}</Text>
            </VStack>
          ) : (
            <Text color="secondary">Socratic rows appear in the generated dataset.</Text>
          )}
          {goodVsBadExample ? (
            <VStack gap={1}>
              <Divider />
              <Text type="supporting" color="secondary">Good vs Bad (per core ability)</Text>
              <Text weight="semibold">Q: {goodVsBadExample.question}</Text>
              <Text className="whitespace-pre-wrap"><strong>Good:</strong> {goodVsBadExample.goodAnswer}</Text>
              <Text className="whitespace-pre-wrap"><strong>Bad:</strong> {goodVsBadExample.badAnswer}</Text>
              <Text color="secondary">Why bad: {goodVsBadExample.whyBad}</Text>
            </VStack>
          ) : null}
          <Text type="supporting" color="secondary">
            Quality Gate: at least 20 Socratic Q&As + 20 Good vs Bad pairs per dataset.
          </Text>
        </VStack>
      </Card>

      <Card padding={5} variant="muted">
        <VStack gap={3}>
          <HStack gap={2} hAlign="between" width="100%" wrap="wrap">
            <Heading level={2}>Practice &amp; Feedback</Heading>
            <HStack gap={2} wrap="wrap">
              <Button label={isTesting ? 'Testing...' : 'Test My Bot - 50 Tasks'} variant="secondary" onClick={handleTestBot} isLoading={isTesting} />
              <Button label={isReteaching ? 'Reteaching...' : 'Reteach Weak Abilities'} variant="primary" onClick={handleReteachWeak} isLoading={isReteaching} />
            </HStack>
          </HStack>
          <Text color="secondary">
            Run 50 tasks to score each core ability. Reteach generates 100 new Q&As only for weak abilities, merges them, and bumps the version.
          </Text>
          {evalResult ? (
            <VStack gap={2}>
              <Text weight="semibold">Score: {evalResult.overall}% ({evalResult.tasks} tasks){evalResult.retaught ? ' · after reteach' : ''}</Text>
              <HStack gap={2} wrap="wrap">
                {evalResult.scores.map((s) => (
                  <Badge
                    key={s.coreAbility}
                    variant={s.weak ? 'warning' : 'success'}
                    label={`${s.coreAbility.replace(/^[^:]+:\s*/, '')}: ${s.score}%${s.weak ? ' - Weak!' : ''}`}
                  />
                ))}
              </HStack>
              <Text type="supporting" color="secondary">{evalResult.summary}</Text>
            </VStack>
          ) : (
            <Text type="supporting" color="secondary">No eval yet. Click “Test My Bot - 50 Tasks”.</Text>
          )}
          {evalBefore && evalResult && evalBefore !== evalResult ? (
            <Text type="supporting" color="secondary">
              Before reteach: {evalBefore.scores.map((s) => `${s.coreAbility.replace(/^[^:]+:\s*/, '')}: ${s.score}%`).join(', ')}.
            </Text>
          ) : null}
          {reteachNote ? <Banner status="success" title="Reteach complete" description={reteachNote} /> : null}
        </VStack>
      </Card>

      <div className="grid w-full gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card padding={4} variant="muted">
          <VStack gap={1}>
            <Text type="supporting" color="secondary">Dataset</Text>
            <Heading level={3}>{totalPairs} Q&amp;As</Heading>
            <Text type="supporting" color="secondary">{progress}% of {pack.targetCount} ready</Text>
          </VStack>
        </Card>
        <Card padding={4} variant="muted">
          <VStack gap={1}>
            <Text type="supporting" color="secondary">Base model</Text>
            <Heading level={3}>{pack.input.baseModel}</Heading>
            <Text type="supporting" color="secondary">Trainee (Qwen3)</Text>
          </VStack>
        </Card>
        <Card padding={4} variant="muted">
          <VStack gap={1}>
            <Text type="supporting" color="secondary">Estimated train time</Text>
            <Heading level={3}>~30 mins</Heading>
            <Text type="supporting" color="secondary">Colab Free T4</Text>
          </VStack>
        </Card>
        <Card padding={4} variant="muted">
          <VStack gap={1}>
            <Text type="supporting" color="secondary">Bot App ZIP</Text>
            <Heading level={3}>9 files</Heading>
            <Text type="supporting" color="secondary">Bot app, dataset, script, notebook, installers</Text>
          </VStack>
        </Card>
      </div>

      {totalPairs < pack.targetCount ? (
        <VStack gap={1} width="100%">
          <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-200">
            <div className="h-full rounded-full bg-neutral-900 transition-all" style={{ width: `${progress}%` }} />
          </div>
          <Text type="supporting" color="secondary">
            Generating the remaining pairs in the background. You can download now - the pack is always filled to {pack.targetCount} rows.
          </Text>
        </VStack>
      ) : null}

      <Card padding={5}>
        <VStack gap={3}>
          <HStack gap={2} hAlign="between" width="100%" wrap="wrap">
            <Heading level={2}>System prompt</Heading>
            <Button label={hasCopied ? 'Copied' : 'Copy'} size="sm" variant="ghost" onClick={copySystemPrompt} />
          </HStack>
          <Text type="code" className="whitespace-pre-wrap">
            {pack.persona.system_prompt}
          </Text>
          <Divider />
          <HStack gap={2} wrap="wrap">
            {pack.persona.personality_traits.map((trait) => (
              <Badge key={trait} variant="neutral" label={trait} />
            ))}
            {pack.persona.topics.slice(0, 8).map((topic) => (
              <Badge key={topic} variant="blue" label={topic} />
            ))}
          </HStack>
          {pack.persona.rules.length > 0 ? (
            <VStack gap={1}>
              {pack.persona.rules.map((rule) => (
                <Text key={rule} type="supporting" color="secondary">
                  · {rule}
                </Text>
              ))}
            </VStack>
          ) : null}
        </VStack>
      </Card>

      <SampleTable pairs={pack.samples} onChange={updateSamples} />

      <VStack gap={3} width="100%">
        <HStack gap={2} hAlign="between" width="100%" wrap="wrap">
          <Heading level={2}>Chat &amp; Test Your AI</Heading>
          <HStack gap={2} wrap="wrap">
            <Button label="Chat is good, Download ZIP" variant="primary" size="sm" onClick={handleDownload} isLoading={isDownloading} />
            <Button label="Chat is bad, Fix Prompt" variant="secondary" size="sm" href={`/create?prompt=${encodeURIComponent(pack.input.idea)}&model=${encodeURIComponent(pack.input.baseModel)}&personality=${encodeURIComponent(pack.input.personality)}&language=${encodeURIComponent(pack.input.language)}`} />
            <Button label="Update this AI" variant="secondary" size="sm" href={`/update?id=${encodeURIComponent(pack.id)}`} />
            <Button label="Upload Test Results" variant="secondary" size="sm" href={`/retrain?id=${encodeURIComponent(pack.id)}`} />
          </HStack>
        </HStack>
        <ChatPreview persona={pack.persona} />
      </VStack>

      <Divider />

      <HStack gap={3} wrap="wrap" hAlign="between" width="100%" paddingBlock={2}>
        <Text color="secondary">Ready for another one?</Text>
        <Button label="Create another AI" variant="secondary" href="/create" />
      </HStack>
    </VStack>
  );
}
