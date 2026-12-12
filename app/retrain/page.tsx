'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { VStack } from '@astryxdesign/core/VStack';
import { loadPack, savePack } from '@/lib/store';
import { Pack, QAPair } from '@/lib/types';

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'my-ai';
}
function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

function RetrainInner() {
  const router = useRouter();
  const params = useSearchParams();
  const id = params.get('id') || '';
  const [pack, setPack] = useState<Pack | null>(null);
  const [failuresText, setFailuresText] = useState('My trained bot got 30/50.\nFailed on:\n1. A customer says their drink arrived late and wants a refund. How do you handle it? -> wrong: said "sorry" with no policy\n2. Wrong topping added to order -> wrong: guessed a random refund\n3. Customer unhappy order arrived cold -> wrong: vague answer\n4. Late delivery complaint -> wrong: no remake/refund rule\n5. Missing pearl topping complaint -> wrong: ignored exact menu price\n6. Angry customer wants refund now -> wrong: no steps\n7. Wrong drink delivered -> wrong: no confirmation\n8. Spilled drink complaint -> wrong: guessed\n9. Delivery 40 min late -> wrong: no policy\n10. Refund asked but reason unclear -> wrong: vague');
  const [isWorking, setIsWorking] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ summary: string; weakAbilities: string[]; count: number; version: number } | null>(null);

  useEffect(() => { if (id) setPack(loadPack(id)); }, [id]);

  async function handleReteach() {
    if (!pack || !failuresText.trim() || isWorking) return;
    setIsWorking(true); setError(null);
    try {
      const res = await fetch('/api/retrain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ persona: pack.persona, failuresText, existingPairs: [...pack.samples, ...pack.extraPairs].slice(-60) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Reteach failed');
      const newPairs: QAPair[] = Array.isArray(data.pairs) ? data.pairs : [];
      const now = new Date().toISOString();
      const current = typeof pack.version === 'number' ? pack.version : 1;
      const nextVersion = Math.round((current + 0.1) * 10) / 10;
      const weak = Array.isArray(data.weakAbilities) ? data.weakAbilities : [];
      const summary = `Failures: ${data.failures || 0} reported. Generated ${newPairs.length} new Q&As for ${weak.join(', ') || 'weak abilities'} with method + reasoning + Good vs Bad. New dataset v${nextVersion} ready to retrain.`;
      const next: Pack = {
        ...pack,
        extraPairs: [...pack.extraPairs, ...newPairs],
        version: nextVersion,
        updatedAt: now,
        retaught: true,
        trainStatus: `Retaught v${nextVersion}`,
        changelog: [...(pack.changelog || []), `v${nextVersion}: ${summary}`],
      };
      savePack(next); setPack(next);
      setResult({ summary, weakAbilities: weak, count: newPairs.length, version: nextVersion });
    } catch (e) { setError((e as Error).message); } finally { setIsWorking(false); }
  }

  async function handleDownload() {
    if (!pack || isDownloading) return;
    setIsDownloading(true); setError(null);
    try {
      const response = await fetch('/api/download', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: pack.input, persona: pack.persona, samples: pack.samples, extraPairs: pack.extraPairs, knowledgeText: pack.knowledgeText }),
      });
      if (!response.ok) throw new Error('Could not build ZIP');
      const blob = await response.blob();
      triggerDownload(blob, `ForgeMyAI-${slugify(pack.persona.persona_name)}-v${pack.version ?? 1}-retrain.zip`);
    } catch (e) { setError((e as Error).message); } finally { setIsDownloading(false); }
  }

  if (!id) return <VStack paddingBlock={10} paddingInline={4}><Text color="secondary">Missing pack id.</Text></VStack>;
  if (!pack) return <VStack paddingBlock={10} paddingInline={4}><Text color="secondary">AI not found in this browser. Open it from My AIs.</Text></VStack>;

  return (
    <VStack gap={6} paddingBlock={8} paddingInline={4} maxWidth={960} width="100%" style={{ margin: '0 auto' }}>
      <HStack gap={2} hAlign="between" width="100%" wrap="wrap">
        <VStack gap={1}>
          <Heading level={1} type="display-2">Upload Test Results → Reteach</Heading>
          <Text color="secondary">Close the loop: paste real model failures, Coach generates fix Q&As, you retrain.</Text>
        </VStack>
        <Badge variant="info" label={`v${pack.version ?? 1}`} />
      </HStack>

      <Card padding={5} variant="muted">
        <VStack gap={2}>
          <Text weight="semibold">{pack.persona.persona_name}</Text>
          <Text color="secondary" type="supporting">Job: {pack.input.job || pack.input.idea}</Text>
          <Text color="secondary" type="supporting">Status: {pack.trainStatus || 'Not Trained'} · {pack.samples.length + pack.extraPairs.length} Q&As</Text>
        </VStack>
      </Card>

      <Card padding={5}>
        <VStack gap={4}>
          <Heading level={2}>1. Paste test results from Colab / Ollama</Heading>
          <Text color="secondary" type="supporting">
            Paste the failures (question + wrong answer). Example: "Got 30/50. Failed: customer asked for refund - bot gave vague answer".
          </Text>
          <TextArea
            label="Test results / failures"
            value={failuresText}
            onChange={setFailuresText}
            rows={10}
            maxLength={6000}
            isRequired
          />
          {error ? <Banner status="error" title="Reteach failed" description={error} /> : null}
          <HStack gap={2} wrap="wrap">
            <Button label={isWorking ? 'Generating fix Q&As...' : 'Reteach Failures (100 Q&As)'} variant="primary" onClick={handleReteach} isDisabled={!failuresText.trim() || isWorking} />
            <Button label="Back to result" variant="secondary" href={`/result/${pack.id}`} />
          </HStack>
        </VStack>
      </Card>

      {result ? (
        <Card padding={5} variant="muted">
          <VStack gap={3}>
            <Heading level={2}>2. Reteach ready</Heading>
            <Text weight="semibold">{result.summary}</Text>
            <HStack gap={2} wrap="wrap">
              {result.weakAbilities.map((a) => <Badge key={a} variant="warning" label={a.replace(/^[^:]+:\s*/, '')} />)}
            </HStack>
            <Text color="secondary" type="supporting">New dataset includes method + reasoning + Good vs Bad for each failure. Version bumped to v{result.version}.</Text>
            <HStack gap={2} wrap="wrap">
              <Button label={`Download Retrain ZIP v${result.version}`} variant="primary" onClick={handleDownload} isLoading={isDownloading} />
              <Button label="Open result" variant="secondary" href={`/result/${pack.id}`} />
            </HStack>
          </VStack>
        </Card>
      ) : null}

      <Card padding={4} variant="muted">
        <VStack gap={1}>
          <Text weight="semibold">Training loop</Text>
          <Text color="secondary" type="supporting">Generate → Download Train ZIP → Train in Colab → Test real model → Upload Test Results → Reteach Failures → Download Retrain ZIP → Loop until 90%+.</Text>
        </VStack>
      </Card>
    </VStack>
  );
}

export default function RetrainPage() {
  return (
    <Suspense fallback={<VStack paddingBlock={10} paddingInline={4}><Text color="secondary">Loading...</Text></VStack>}>
      <RetrainInner />
    </Suspense>
  );
}
