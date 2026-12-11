'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { VStack } from '@astryxdesign/core/VStack';
import { readActiveProvider, readCustomBaseUrl, readProviderKey, readProviderModel } from '@/lib/byok';
import { loadPack, savePack } from '@/lib/store';
import { Pack, QAPair } from '@/lib/types';

const MODES = [
  { value: 'add', label: 'Keep old + Add 100 new Q&As' },
  { value: 'regen', label: 'Regenerate all 500 Q&As' },
];

function UpdateInner() {
  const router = useRouter();
  const params = useSearchParams();
  const id = params.get('id') || '';
  const [pack, setPack] = useState<Pack | null>(null);
  const [instruction, setInstruction] = useState('');
  const [mode, setMode] = useState<'add' | 'regen'>('add');
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    setPack(loadPack(id));
  }, [id]);

  async function handleUpdate() {
    if (!pack || !instruction.trim() || isWorking) return;
    setIsWorking(true);
    setError(null);
    try {
      const provider = readActiveProvider();
      const userKey = readProviderKey(provider);
      const model = readProviderModel(provider);
      const baseUrl = readCustomBaseUrl();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-coach-provider': provider,
        ...(model ? { 'x-coach-model': model } : {}),
        ...(baseUrl ? { 'x-coach-base-url': baseUrl } : {}),
        ...(userKey ? { 'x-coach-key': userKey } : {}),
        ...(provider === 'gemini' && userKey ? { 'x-gemini-key': userKey } : {}),
      };

      const now = new Date().toISOString();
      const currentVersion = pack.version ?? 1;
      const snapshot = {
        version: currentVersion,
        createdAt: pack.updatedAt || pack.createdAt,
        persona: pack.persona,
        samples: pack.samples,
        extraPairs: pack.extraPairs,
        note: `v${currentVersion} snapshot before update`,
      };

      // Ask the coach for an updated persona/samples based on instruction.
      const genRes = await fetch('/api/generate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          idea: `${pack.input.idea}. Update instruction: ${instruction.trim()}. Keep the same core persona but apply this update.`,
          baseModel: pack.input.baseModel,
          language: pack.input.language,
          personality: pack.input.personality,
          knowledgeText: pack.knowledgeText || undefined,
        }),
      });
      const genData = await genRes.json();
      if (!genRes.ok) throw new Error(genData?.error || 'Update failed');

      let newSamples: QAPair[] = Array.isArray(genData.samples) ? genData.samples.slice(0, 20) : (genData.persona?.sample_qa || []).slice(0, 20);
      let newExtra: QAPair[] = [];

      if (mode === 'add') {
        // Keep old pairs and add 100 new.
        const existing = [...pack.samples, ...pack.extraPairs];
        const existingQuestions = existing.map((p) => p.question);
        let added: QAPair[] = [];
        for (let i = 0; i < 2; i++) {
          const batchRes = await fetch('/api/generate', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              mode: 'batch',
              persona: genData.persona,
              existingQuestions: [...existingQuestions, ...added.map((p) => p.question)],
              count: 50,
            }),
          });
          const batchData = await batchRes.json();
          if (batchRes.ok && Array.isArray(batchData.pairs)) {
            added = [...added, ...batchData.pairs];
          }
        }
        newSamples = pack.samples; // keep original showcase
        newExtra = [...pack.extraPairs, ...added].slice(0, Math.max(0, (pack.targetCount || 500) - pack.samples.length));
      } else {
        // Regenerate all 500: replace samples, clear extras (result page will refill)
        newExtra = [];
      }

      const next: Pack = {
        ...pack,
        version: currentVersion + 1,
        updatedAt: now,
        persona: genData.persona || pack.persona,
        samples: newSamples,
        extraPairs: newExtra,
        demoMode: Boolean(genData.demoMode),
        notice: typeof genData.notice === 'string' ? genData.notice : pack.notice,
        history: [...(pack.history || []), snapshot],
        changelog: [...(pack.changelog || []), `v${currentVersion + 1}: ${instruction.trim()} (${mode === 'add' ? 'kept old + added 100' : 'regenerated'})`],
      };
      savePack(next);
      router.push(`/result/${next.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setIsWorking(false);
    }
  }

  if (!id) return <VStack paddingBlock={10} paddingInline={4}><Text color="secondary">Missing id.</Text></VStack>;
  if (!pack) return <VStack paddingBlock={10} paddingInline={4}><Text color="secondary">AI not found in this browser.</Text></VStack>;

  const qas = pack.samples.length + pack.extraPairs.length;

  return (
    <VStack gap={6} paddingBlock={8} paddingInline={4} maxWidth={900} width="100%" style={{ margin: '0 auto' }}>
      <HStack gap={2} hAlign="between" width="100%" wrap="wrap">
        <VStack gap={1}>
          <Heading level={1} type="display-2">Update AI</Heading>
          <Text color="secondary">Evolve your AI to a new version. Old version stays downloadable.</Text>
        </VStack>
        <Badge variant="info" label={`Current v${pack.version ?? 1}`} />
      </HStack>

      <Card padding={5} variant="muted">
        <VStack gap={2}>
          <Text weight="semibold">{pack.persona.persona_name}</Text>
          <Text color="secondary">Version v{pack.version ?? 1} · {qas} Q&As · {pack.input.personality} · {pack.input.language}</Text>
          <Text color="secondary" type="supporting">{pack.input.idea}</Text>
        </VStack>
      </Card>

      <Card padding={5} elevation="low">
        <VStack gap={4}>
          <TextArea
            label="What to update?"
            placeholder="e.g. Make it funnier, add nutrition advice, be stricter about form"
            value={instruction}
            onChange={setInstruction}
            rows={4}
            maxLength={500}
            isRequired
          />
          <Selector
            label="Update mode"
            options={MODES}
            value={mode}
            onChange={(v) => setMode((v as 'add' | 'regen') || 'add')}
            width={320}
          />
          <Text color="secondary" type="supporting">
            {mode === 'add'
              ? 'Keeps your current Q&As and adds ~100 new ones based on the update instruction. Version bumps up.'
              : 'Regenerates persona + 20 samples and refills toward 500. Your old version is saved in history.'}
          </Text>
          {error ? <Banner status="error" title="Update failed" description={error} /> : null}
          <HStack gap={2}>
            <Button label={isWorking ? 'Updating...' : `Update to v${(pack.version ?? 1) + 1}`} variant="primary" onClick={handleUpdate} isDisabled={!instruction.trim() || isWorking} />
            <Button label="Cancel" variant="secondary" href={`/result/${pack.id}`} />
          </HStack>
        </VStack>
      </Card>

      {pack.history && pack.history.length > 0 ? (
        <Card padding={5} variant="muted">
          <VStack gap={2}>
            <Text weight="semibold">Version history (old ZIPs still downloadable)</Text>
            {pack.history.map((h) => (
              <HStack key={`${h.version}-${h.createdAt}`} gap={2} hAlign="between" width="100%" wrap="wrap">
                <Text color="secondary" type="supporting">
                  v{h.version} · {new Date(h.createdAt).toLocaleString()} · {h.samples.length + h.extraPairs.length} Q&As {h.note ? `· ${h.note}` : ''}
                </Text>
                <Button
                  label={`Download v${h.version} ZIP`}
                  variant="secondary"
                  size="sm"
                  onClick={async () => {
                    const response = await fetch('/api/download', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ input: pack.input, persona: h.persona, samples: h.samples, extraPairs: h.extraPairs, knowledgeText: pack.knowledgeText }),
                    });
                    if (!response.ok) return;
                    const blob = await response.blob();
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `ForgeMyAI-${(h.persona.persona_name || 'ai').toLowerCase().replace(/[^a-z0-9]+/g,'-')}-v${h.version}.zip`;
                    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
                  }}
                />
              </HStack>
            ))}
          </VStack>
        </Card>
      ) : null}
    </VStack>
  );
}

export default function UpdatePage() {
  return (
    <Suspense fallback={<VStack paddingBlock={10} paddingInline={4}><Text color="secondary">Loading...</Text></VStack>}>
      <UpdateInner />
    </Suspense>
  );
}
