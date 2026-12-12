'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { KeyBanner } from '@/components/KeyBanner';
import { readActiveProvider, readCustomBaseUrl, readProviderKey, readProviderModel } from '@/lib/byok';
import { makePackId, savePack } from '@/lib/store';
import { isClassicRepo } from '@/lib/repo-trust';
import { BaseModel, Language, Pack, Personality, RepoInfo } from '@/lib/types';

const BASE_MODEL_OPTIONS = [
  { value: 'Qwen3-0.6B', label: 'Qwen3-0.6B (Fast Demo)' },
  { value: 'Qwen3-1.7B', label: 'Qwen3-1.7B (Balanced)' },
  { value: 'Qwen3-4B', label: 'Qwen3-4B (Best Quality)' },
];

const LANGUAGE_OPTIONS = [
  { value: 'Cantonese + English', label: 'Cantonese + English' },
  { value: 'English Only', label: 'English Only' },
  { value: 'Chinese', label: 'Chinese' },
];

const PERSONALITY_OPTIONS = [
  { value: 'Funny', label: 'Funny' },
  { value: 'Strict', label: 'Strict' },
  { value: 'Friendly', label: 'Friendly' },
  { value: 'Professional', label: 'Professional' },
];

function formatStars(stars: number): string {
  if (stars >= 1000) return `${(stars / 1000).toFixed(stars >= 100000 ? 0 : 1)}k`;
  return String(stars);
}

const JOB_TEMPLATES = [
  {
    id: 'shop',
    label: 'Answer Same Customer Questions (Shop Bot)',
    job: 'Answering customer questions',
    prompt: 'Answer my bubble tea shop questions: price, menu, delivery, opening hours, and ingredients.',
    knowledgeHint: 'Paste the boring text you repeat: menu, FAQs, prices, delivery rules, opening hours.',
  },
  {
    id: 'tutor',
    label: 'Answer Same Student Questions (Tutor Bot)',
    job: 'Answering student questions',
    prompt: "Answer my students' DSE math questions with clear step-by-step explanations.",
    knowledgeHint: 'Paste the boring text you repeat: syllabus notes, common questions, marking rules, formulas.',
  },
  {
    id: 'creator',
    label: 'Write Same Captions / Emails (Creator Bot)',
    job: 'Writing captions and emails',
    prompt: 'Write IG captions for my cafe in my style. Keep them short, warm, and on-brand.',
    knowledgeHint: 'Paste the boring text you repeat: brand voice notes, past captions, email templates, product names.',
  },
  {
    id: 'office',
    label: 'Summarize Same Reports / Notes (Office Bot)',
    job: 'Summarizing reports and notes',
    prompt: 'Summarize my meeting notes into a clear weekly report with action items.',
    knowledgeHint: 'Paste the boring text you repeat: meeting notes, report template, team names, recurring metrics.',
  },
  {
    id: 'coach',
    label: 'Coach Same Training (Gym / Skill Bot)',
    job: 'Coaching repeated training',
    prompt: 'Coach my gym form and give the same corrections every time for squats, bench, and deadlift.',
    knowledgeHint: 'Paste the boring text you repeat: workout plan, form cues, common mistakes, rules.',
  },
  {
    id: 'custom',
    label: 'Custom Redundant Job',
    job: 'Replacing a redundant job',
    prompt: '',
    knowledgeHint: 'Paste the boring text you repeat: FAQs, templates, notes, rules, menu, scripts.',
  },
] as const;

export default function CreatePage() {
  const router = useRouter();
  const [idea, setIdea] = useState('');
  const [job, setJob] = useState('');
  const [baseModel, setBaseModel] = useState<BaseModel>('Qwen3-1.7B');
  const [language, setLanguage] = useState<Language>('English Only');
  const [personality, setPersonality] = useState<Personality>('Friendly');
  const [timesPerDay, setTimesPerDay] = useState('20');
  const [minsPerTask, setMinsPerTask] = useState('3');
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [knowledgeText, setKnowledgeText] = useState('');
  const [knowledgeName, setKnowledgeName] = useState<string | null>(null);
  const [knowledgeHint, setKnowledgeHint] = useState('Paste the boring text you repeat: menu, FAQs, email template, notes.');
  const [mode, setMode] = useState<'free' | 'pro'>('free');
  const [repos, setRepos] = useState<RepoInfo[]>([]);
  const [filteredRepos, setFilteredRepos] = useState<{ name: string; score?: number; reason: string }[]>([]);
  const [selectedRepos, setSelectedRepos] = useState<string[]>([]);
  const [repoKeywords, setRepoKeywords] = useState<string[]>([]);
  const [repoMessage, setRepoMessage] = useState('');
  const [repoFallback, setRepoFallback] = useState(false);
  const [isSearchingRepos, setIsSearchingRepos] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const prompt = params.get('prompt');
    if (prompt) setIdea(prompt);
    const model = (params.get('model') ?? params.get('baseModel') ?? '').trim().toLowerCase();
    if (model) {
      const match = BASE_MODEL_OPTIONS.find(
        (option) =>
          option.value.toLowerCase() === model ||
          option.value.toLowerCase().includes(model) ||
          model.includes(option.value.toLowerCase().replace('qwen3-', '')),
      );
      if (match) setBaseModel(match.value as BaseModel);
    }
    const personalityParam = (params.get('personality') ?? '').trim().toLowerCase();
    if (personalityParam) {
      const match = PERSONALITY_OPTIONS.find((option) => option.value.toLowerCase() === personalityParam);
      if (match) setPersonality(match.value as Personality);
    }
    const languageParam = (params.get('language') ?? '').trim().toLowerCase();
    if (languageParam) {
      const match = LANGUAGE_OPTIONS.find((option) => option.value.toLowerCase() === languageParam);
      if (match) setLanguage(match.value as Language);
    }
    const jobParam = params.get('job');
    if (jobParam) setJob(jobParam);
  }, []);

  function applyTemplate(t: (typeof JOB_TEMPLATES)[number]) {
    setJob(t.job);
    if (t.prompt) setIdea(t.prompt);
    setKnowledgeHint(t.knowledgeHint);
  }

  async function findRepos(nextMode: 'free' | 'pro' = mode) {
    if (nextMode !== 'pro' || isSearchingRepos) return;
    const jobText = `${idea} ${job}`.trim();
    if (!jobText) {
      setRepoMessage('Describe the job first, then find repos.');
      return;
    }
    setIsSearchingRepos(true);
    setRepoMessage('');
    try {
      const response = await fetch('/api/github-repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobText }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Repo search failed');
      const found: RepoInfo[] = Array.isArray(data.repos) ? data.repos : [];
      setRepos(found);
      const rawFiltered: unknown[] = Array.isArray(data.filtered) ? data.filtered : [];
      setFilteredRepos(
        rawFiltered
          .filter(
            (item): item is { name: string; score?: number; reason?: string } =>
              Boolean(item) && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string',
          )
          .map((item) => ({
            name: item.name,
            score: typeof item.score === 'number' ? item.score : undefined,
            reason: item.reason || 'untrusted',
          })),
      );
      setRepoKeywords(Array.isArray(data.keywords) ? data.keywords : []);
      setRepoFallback(Boolean(data.fallback));
      setRepoMessage(typeof data.message === 'string' ? data.message : '');
      setSelectedRepos(found.map((repo) => repo.name));
    } catch (caught) {
      setRepos([]);
      setFilteredRepos([]);
      setSelectedRepos([]);
      setRepoFallback(true);
      setRepoMessage((caught as Error).message || 'No repos found, using Coach knowledge');
    } finally {
      setIsSearchingRepos(false);
    }
  }

  function switchMode(value: string) {
    const next = value === 'pro' ? 'pro' : 'free';
    setMode(next);
    if (next === 'pro' && repos.length === 0) void findRepos('pro');
  }

  function toggleRepo(name: string, checked: boolean) {
    setSelectedRepos((previous) => (checked ? [...new Set([...previous, name])] : previous.filter((item) => item !== name)));
  }

  const times = Math.max(0, Number(timesPerDay) || 0);
  const mins = Math.max(0, Number(minsPerTask) || 0);
  const hoursSavedPerWeek = ((times * mins * 7) / 60);

  async function handleGenerate() {
    if (!idea.trim() || isGenerating) return;
    setIsGenerating(true);
    setError(null);
    try {
      const provider = readActiveProvider();
      const userKey = readProviderKey(provider);
      const model = readProviderModel(provider);
      const baseUrl = readCustomBaseUrl();
      const response = await fetch('/api/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-coach-provider': provider,
          ...(model ? { 'x-coach-model': model } : {}),
          ...(baseUrl ? { 'x-coach-base-url': baseUrl } : {}),
          ...(userKey ? { 'x-coach-key': userKey } : {}),
          ...(provider === 'gemini' && userKey ? { 'x-gemini-key': userKey } : {}),
        },
        body: JSON.stringify({
          idea,
          baseModel,
          language,
          personality,
          knowledgeText: knowledgeText.trim().slice(0, 8000) || undefined,
          job: job.trim() || undefined,
          pro: mode === 'pro' || undefined,
          repos: mode === 'pro' ? repos.filter((repo) => selectedRepos.includes(repo.name)) : undefined,
          filteredRepos: mode === 'pro' && filteredRepos.length ? filteredRepos.map((repo) => repo.name) : undefined,
          timesPerDay: times || undefined,
          minsPerTask: mins || undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'The Coach could not generate your pack.');

      const pack: Pack = {
        id: makePackId(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        version: 1,
        changelog: ['v1: initial generation'],
        history: [],
        knowledgeText: knowledgeText.trim().slice(0, 8000) || '',
        input: { idea: idea.trim(), baseModel, language, personality, job: job.trim() || undefined, pro: mode === 'pro' || undefined, timesPerDay: times || undefined, minsPerTask: mins || undefined },
        persona: data.persona,
        samples: Array.isArray(data.samples) ? data.samples.slice(0, 20) : data.persona.sample_qa,
        extraPairs: [],
        targetCount: 500,
        demoMode: Boolean(data.demoMode),
        notice: typeof data.notice === 'string' ? data.notice : undefined,
      };
      savePack(pack);
      router.push(`/result/${pack.id}`);
    } catch (caught) {
      setError((caught as Error).message);
      setIsGenerating(false);
    }
  }

  return (
    <VStack gap={6} paddingBlock={8} paddingInline={4} maxWidth={1120} width="100%" style={{ margin: '0 auto' }}>
      <VStack gap={2} hAlign="center">
        <Heading level={1} type="display-2" justify="center">
          What ONE job should your local AI do precisely?
        </Heading>
        <Text color="secondary" justify="center">
          Pick ONE job. Precise beats general. Example: &quot;Answer my bubble tea shop questions precisely: price $30, menu, delivery&quot;
        </Text>
      </VStack>

      <div className="grid w-full gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <Card padding={6} elevation="low">
          <VStack gap={5}>
            <KeyBanner />

            <VStack gap={2} width="100%">
              <Text type="label">Training source</Text>
              <SegmentedControl label="Training source" value={mode} onChange={switchMode}>
                <SegmentedControlItem value="free" label="Free - Coach Knowledge Only" />
                <SegmentedControlItem value="pro" label="PRO - Coach + High-Star GitHub Repos" />
              </SegmentedControl>
              <Text color="secondary" type="supporting">
                Free: Coach brain only. PRO: Coach + best GitHub repos + real code examples.
              </Text>
            </VStack>

            {mode === 'pro' ? (
              <Card padding={4} variant="muted">
                <VStack gap={3}>
                  <HStack gap={2} wrap="wrap" vAlign="center">
                    <Heading level={3}>PRO - High-Star GitHub Repos</Heading>
                    <Badge variant="info" label="Try Free - Waitlist" />
                  </HStack>
                  <Text color="secondary" type="supporting">
                    We search public GitHub repos with 1000+ stars, then train your local AI from real README
                    code and facts - not hallucination. Tick the repos you want to use.
                  </Text>
                  <HStack gap={2} wrap="wrap">
                    <Button
                      label={isSearchingRepos ? 'Finding top repos...' : 'Find top GitHub repos'}
                      variant="secondary"
                      size="sm"
                      isLoading={isSearchingRepos}
                      onClick={() => findRepos('pro')}
                    />
                    {repoKeywords.length > 0 ? (
                      <Text color="secondary" type="supporting">
                        Keywords: {repoKeywords.join(', ')}
                      </Text>
                    ) : null}
                  </HStack>
                  {repoMessage ? (
                    <Text color={repoFallback ? 'secondary' : 'primary'} type="supporting">
                      {repoFallback ? 'No repos found, using Coach knowledge' : repoMessage}
                    </Text>
                  ) : null}
                  {filteredRepos.length > 0 ? (
                    <Text color="secondary" type="supporting">
                      Filtered:{' '}
                      {filteredRepos
                        .map((repo) => `${repo.name}${repo.score !== undefined ? ` ${repo.score}` : ''}`)
                        .join(', ')}
                    </Text>
                  ) : null}
                  {repos.length > 0 ? (
                    <VStack gap={2} width="100%">
                      {repos.map((repo) => (
                        <Card key={repo.name} padding={3} variant="default">
                          <HStack gap={3} vAlign="start" width="100%">
                            <CheckboxInput
                              label={`Use ${repo.name}`}
                              isLabelHidden
                              value={selectedRepos.includes(repo.name)}
                              onChange={(checked) => toggleRepo(repo.name, checked)}
                            />
                            <VStack gap={1} width="100%">
                              <HStack gap={2} wrap="wrap" vAlign="center">
                                <Text weight="semibold">{repo.name}</Text>
                                <Badge variant="info" label={`Trust Score: ${repo.trustScore ?? '-'}`} />
                                {isClassicRepo(repo) ? (
                                  <Badge variant="success" label="Classic - Finished, still trusted" />
                                ) : null}
                                <Badge variant="neutral" label={`${formatStars(repo.stars)} stars`} />
                                <Badge variant="neutral" label={`${formatStars(repo.forks ?? 0)} forks`} />
                                <Badge variant="neutral" label={repo.license} />
                              </HStack>
                              <Text color="secondary" type="supporting">
                                {repo.description || 'No description'}
                              </Text>
                              <Text color="secondary" type="supporting">
                                {repo.html_url}
                              </Text>
                            </VStack>
                          </HStack>
                        </Card>
                      ))}
                      <Text color="secondary" type="supporting">
                        {selectedRepos.length} of {repos.length} repos selected. READMEs are capped at 8000 chars each,
                        20000 chars total.
                      </Text>
                    </VStack>
                  ) : null}
                </VStack>
              </Card>
            ) : null}

            <VStack gap={2} width="100%">
              <Text type="label">Job templates (one click)</Text>
              <div className="grid w-full gap-2 md:grid-cols-2">
                {JOB_TEMPLATES.map((t) => (
                  <Button key={t.id} label={t.label} variant="secondary" size="sm" onClick={() => applyTemplate(t)} />
                ))}
              </div>
            </VStack>

            <TextArea
              label="What redundant work do you want to replace?"
              placeholder="Example: Answer my bubble tea shop questions: price, menu, delivery. Same questions every day."
              value={idea}
              onChange={(value) => setIdea(value)}
              rows={5}
              maxLength={600}
              isRequired
              description="Describe the repeatable job. The bot will be built to do this exact work, not general chat."
            />

            <VStack gap={2} width="100%">
              <Text type="label">Paste the boring text you repeat (knowledge)</Text>
              <Text color="secondary" type="supporting">
                {knowledgeHint}
              </Text>
              <input
                type="file"
                accept=".txt,.md,text/plain,text/markdown"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const text = await file.text();
                  setKnowledgeName(file.name);
                  setKnowledgeText((prev) => (prev ? prev + '\n' + text : text).slice(0, 8000));
                }}
              />
              <TextArea
                label="Or paste knowledge text"
                placeholder="Paste menu, FAQs, email templates, notes, rules..."
                value={knowledgeText}
                onChange={(value) => setKnowledgeText(value.slice(0, 8000))}
                rows={4}
                maxLength={8000}
                description={knowledgeText ? `Used ${knowledgeText.length} chars${knowledgeName ? ` (loaded ${knowledgeName})` : ''}` : 'Optional. Up to 8000 chars.'}
              />
            </VStack>

            <HStack gap={4} wrap="wrap" width="100%">
              <TextInput
                label="How many times per day?"
                placeholder="20"
                value={timesPerDay}
                onChange={setTimesPerDay}
                width={220}
              />
              <TextInput
                label="How many mins each?"
                placeholder="3"
                value={minsPerTask}
                onChange={setMinsPerTask}
                width={220}
              />
            </HStack>
            <Text color="secondary" type="supporting">
              Time saved: ~{hoursSavedPerWeek.toFixed(1)} hrs / week ({times} times/day × {mins} mins × 7 days).
            </Text>

            <Selector
              label="Base Model"
              options={BASE_MODEL_OPTIONS}
              value={baseModel}
              onChange={(value) => value && setBaseModel(value as BaseModel)}
              isRequired
            />

            <HStack gap={4} wrap="wrap" width="100%">
              <Selector
                label="Language"
                options={LANGUAGE_OPTIONS}
                value={language}
                onChange={(value) => value && setLanguage(value as Language)}
                isRequired
              />
              <Selector
                label="Personality"
                options={PERSONALITY_OPTIONS}
                value={personality}
                onChange={(value) => value && setPersonality(value as Personality)}
                isRequired
              />
            </HStack>

            {error ? <Banner status="error" title="Generation failed" description={error} /> : null}

            <Button
              label={mode === 'pro' ? 'PRO - Try Free - Join Waitlist for Launch' : 'Generate My Bot App'}
              variant="primary"
              size="lg"
              isLoading={isGenerating}
              isDisabled={!idea.trim()}
              onClick={handleGenerate}
            />
            <Text type="supporting" color="secondary">
              {mode === 'pro'
                ? 'PRO is free to try during launch. Waitlist only - no payment yet. Free stays exactly as it is.'
                : 'No account needed. Your bot is saved in this browser.'}
            </Text>
          </VStack>
        </Card>

        <VStack gap={4}>
          <Card padding={5} variant="muted">
            <VStack gap={2}>
              <Heading level={3}>How big model trains small model (5 steps)</Heading>
              <Text>1. <strong>Big Model understands the job</strong> — reads your prompt + knowledge.</Text>
              <Text>2. <strong>Writes the Textbook</strong> — persona, method, knowledge.</Text>
              <Text>3. <strong>Writes 500 exercises</strong> — Q&As that follow the method (normal, Socratic, good vs bad, hard, negative).</Text>
              <Text>4. <strong>Small model studies with LoRA</strong> — you train in Colab (free GPU).</Text>
              <Text>5. <strong>Small model works alone offline</strong> — your bot app, no cloud.</Text>
            </VStack>
          </Card>

          <Card padding={5} variant="muted">
            <VStack gap={2}>
              <Heading level={3}>What this is</Heading>
              <Text>
                <strong>Not a chatbot.</strong> A worker bot app that does one boring job you repeat.
              </Text>
              <Text color="secondary">
                Grok replaces redundant work on their cloud. ForgeMyAI replaces it on your computer — offline, owned by you.
              </Text>
            </VStack>
          </Card>

          <Card padding={5}>
            <VStack gap={2}>
              <Heading level={3}>What you get</Heading>
              <Text>· A Bot App (local, offline) that does your repeatable job</Text>
              <Text>· 500 task Q&amp;A pairs (dataset.jsonl)</Text>
              <Text>· Unsloth training script + Colab notebook</Text>
              <Text>· Modelfile, installers and a beginner README</Text>
            </VStack>
          </Card>
        </VStack>
      </div>
    </VStack>
  );
}
