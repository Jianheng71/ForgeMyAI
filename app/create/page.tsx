'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { VStack } from '@astryxdesign/core/VStack';
import { KeyBanner } from '@/components/KeyBanner';
import { readActiveProvider, readCustomBaseUrl, readProviderKey, readProviderModel } from '@/lib/byok';
import { makePackId, savePack } from '@/lib/store';
import { BaseModel, Language, Pack, Personality } from '@/lib/types';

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

export default function CreatePage() {
  const router = useRouter();
  const [idea, setIdea] = useState('');
  const [baseModel, setBaseModel] = useState<BaseModel>('Qwen3-1.7B');
  const [language, setLanguage] = useState<Language>('English Only');
  const [personality, setPersonality] = useState<Personality>('Funny');
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [knowledgeText, setKnowledgeText] = useState('');
  const [knowledgeName, setKnowledgeName] = useState<string | null>(null);

  useEffect(() => {
    // Shared links carry prompt + model + personality so opening one restores
    // all three exactly as the sender had them.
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
  }, []);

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
          // backward compat for Gemini
          ...(provider === 'gemini' && userKey ? { 'x-gemini-key': userKey } : {}),
        },
        body: JSON.stringify({ idea, baseModel, language, personality }),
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
        input: { idea: idea.trim(), baseModel, language, personality },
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
          Create your AI
        </Heading>
        <Text color="secondary" justify="center">
          One prompt, three choices. The Coach handles the rest.
        </Text>
      </VStack>

      <div className="grid w-full gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <Card padding={6} elevation="low">
          <VStack gap={5}>
            <KeyBanner />
            <TextArea
              label="Describe your AI"
              placeholder="Describe any AI you want... e.g. a gym coach, an Italian chef, a math tutor for kids"
              value={idea}
              onChange={(value) => setIdea(value)}
              rows={5}
              maxLength={500}
              isRequired
              description="Who is it, how does it talk, and what should it do? One or two sentences is plenty."
            />

            <VStack gap={2} width="100%">
              <Text type="label">Upload your knowledge (optional)</Text>
              <Text color="secondary" type="supporting">
                Add .txt/.md or paste text (menu, notes, rules). The Coach will use it for facts.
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
                placeholder="Paste notes, menu, company rules, FAQ..."
                value={knowledgeText}
                onChange={(value) => setKnowledgeText(value.slice(0, 8000))}
                rows={4}
                maxLength={8000}
                description={knowledgeText ? `Used ${knowledgeText.length} chars${knowledgeName ? ` (loaded ${knowledgeName})` : ''}` : 'Optional. Up to 8000 chars.'}
              />
            </VStack>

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

            {error ? (
              <Banner status="error" title="Generation failed" description={error} />
            ) : null}

            <Button
              label="Generate My AI Pack"
              variant="primary"
              size="lg"
              isLoading={isGenerating}
              isDisabled={!idea.trim()}
              onClick={handleGenerate}
            />
            <Text type="supporting" color="secondary">
              No account needed. Your pack is saved in this browser.
            </Text>
          </VStack>
        </Card>

        <VStack gap={4}>
          <Card padding={5} variant="muted">
            <VStack gap={2}>
              <Heading level={3}>Coach vs Trainee</Heading>
              <Text>
                <strong>Coach</strong> - the big cloud teacher (Gemini). It writes the persona and the
                dataset. It never ships to you.
              </Text>
              <Text>
                <strong>Trainee</strong> - the small Qwen model you train. It learns from the Coach and
                is what you download.
              </Text>
            </VStack>
          </Card>

          <Card padding={5}>
            <VStack gap={2}>
              <Heading level={3}>What you get</Heading>
              <Text>· 500 Q&amp;A training pairs (dataset.jsonl)</Text>
              <Text>· Unsloth LoRA training script + config</Text>
              <Text>· One-click Colab notebook</Text>
              <Text>· Modelfile, installers and a beginner README</Text>
            </VStack>
          </Card>
        </VStack>
      </div>
    </VStack>
  );
}
